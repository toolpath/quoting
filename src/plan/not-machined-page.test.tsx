import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FeatureSheets } from '@toolpath/dfm/model'
import type { PartPick } from '@toolpath/viewer'
import { Dialog, Toast } from '@toolpath/ui'
import { useEffect, useState, type ComponentProps, type ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  type ApplyBlocked,
  type AssemblyApplyPart,
  type AssemblyBody,
  type DfmRuleSetSummary,
  type EstimateStatePayload,
  type ExplicitToolLibrarySummary,
  type ImplicitToolLibrarySummary,
  type MachineProfileSummary,
  type MaterialSummary,
  type PartSummary,
  type QuoteDetail,
} from '../api'
import { frameIdOf, tagsOf, type DraftSetup, type EnginePlan } from '@toolpath/plan'
import { foldersOf, planInAViseOf, planOfFolders } from './draft-test-support'
import { defaultStock, NO_FIRST_SETUP, STOCK_BODY_LOST } from '@toolpath/quoting/inputs'
import { isWaiting, type PartStage } from '@toolpath/quoting'
import type { PlanDraft, StockProfileSummary } from './plan-draft'
import { makeRule, OUTSIDE_CRIB_RULE } from '../common/dfm-rule-sets'
import { AnnouncerProvider } from '../common/announcer'
import { HelpButton } from '../common/top-bar'
import { TourProvider } from '../common/tours'
import { UnitsProvider } from '../common/units-context'
import type { PartViewer } from '../estimate/part-viewer'
import { UNMACHINED_METRIC } from '../common/dfm-flags'
import { paintColor } from './dfm-plan'
import { dragTo, layOutRows, waitOutClickBlock } from './drag-test-support'
import { PartPlan, type AssemblyContext } from './part-plan'
import { forgetAssemblyModels } from './use-assembly-models'
import { movePart } from '../quotes/quote-status'
import { Timeline } from '../quotes/timeline'
import type { PlanPageHandle } from './plan-page-bridge'
import { cssColor, LOCKED } from './plan-tree'
import { shownReach } from '../viewer/part-paint'
import { markerLook } from '../viewer/tilt-reach'
import { library, machine } from '../profiles/test-support'
import { clearPlanEdits, readPlanEdits, writePlanEdits } from './plan-edits-storage'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as PlanPageBridgeModule from './plan-page-bridge'
import type * as ReactModule from 'react'

/** The colours the page paints faces with, written out so a changed colour fails here. */
const DONE_COLOR = 0x64748b
const UNMACHINED_FACE_COLOR = 0xb91c1c
const OTHER_FOLDER_COLOR = 0x525252

/*
  The Not machined list and taking work out, on the real plan page with the real draft hook: a stub
  model, plan and server, and a stand-in viewer whose props say what the part shows and whose
  callbacks are the part's clicks.
*/

type PartViewerProps = ComponentProps<typeof PartViewer>

const up = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }
/** A way none of the part's directions is: a new setup picked so waits for Add setup (D-90). */
const tilted = { x: 0, y: 0.6, z: 0.8 }

const MODEL = {
  partId: 'engine-part',
  kernelVersion: 'k1',
  // Analyzed with region plans: the page offers Create/Edit and region-by-region trays (D-39).
  preparationId: 'prep-1',
  candidateDirections: [up, side],
  regions: [
    { idx: 1, area: 100, shapeKind: 'Plane' },
    { idx: 2, area: 30, shapeKind: 'Plane' },
    { idx: 3, area: 20, shapeKind: 'Cylinder' },
    // Regions 4 and 6 were split from one CAD face; Ignore takes regions, not faces.
    { idx: 4, area: 10, shapeKind: 'Plane', splitOrigin: 1 },
    { idx: 5, area: 40, shapeKind: 'Plane' },
    { idx: 6, area: 5, shapeKind: 'Plane', splitOrigin: 1 },
  ],
  features: [
    // Toolpath's plan cuts this one, so regions 1 and 6 are machined.
    { tag: 'planned', featureType: 'face', regionIdxs: [1, 6], machiningDirection: up },
    { tag: 'c0ffee', featureType: 'pocket', regionIdxs: [2, 3], machiningDirection: up },
    { tag: 'floor', featureType: 'face', regionIdxs: [3], machiningDirection: up },
    // No folder faces +X.
    { tag: 'slot', featureType: 'open_pocket', regionIdxs: [4], machiningDirection: side },
  ],
  // Face 5 is in no feature.
}

const planOf = (setups: EnginePlan['setups']): EnginePlan => ({
  planId: 'plan-1',
  jobId: 'job-1',
  level: 'toolpathed',
  kernelVersion: 'k1',
  issues: [],
  setupPlan: null,
  setups,
})
/** Toolpath's plan of the draft's one folder (`draftOf`): its setup planned from it. */
const PLAN = planOf([
  {
    idx: 0,
    direction: up,
    statedSetup: 0,
    unmachined: [],
    actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned'] }],
  },
])
/** Toolpath's plan with a setup it added past the draft's one folder: the slot, cut from +X. */
const PLAN_WITH_SIDE = planOf([
  ...PLAN.setups,
  {
    idx: 1,
    direction: side,
    unmachined: [],
    actions: [{ idx: 0, toolName: 'T2', featureTags: ['slot'] }],
  },
])

const draftOf = (features: Array<string> = []): PlanDraft => ({
  ...planOfFolders([{ id: 'f1', name: 'Folder 1', direction: up, features, groups: [] }]),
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
})

const stub = vi.hoisted(() => ({
  viewer: null as PartViewerProps | null,
  /** How many times the viewer has been drawn. */
  viewerRenders: 0,
  /** The part's report as the viewer reads it, where a test wants another than MODEL. */
  model: null as typeof MODEL | null,
  /** The viewer reads no report: the part has no model. */
  noModel: false,
  /** The viewer's reads are held back, the last waiting here to land; else they land at once. */
  holdReports: false,
  landReport: null as (() => void) | null,
  /** The viewer draws its bar of tools, which the page's tours point at. */
  toolbar: false,
  plan: null as EnginePlan | null,
  /** The next plan read's answer, where a test holds it back; null, `plan` at once. */
  planRead: null as Promise<EnginePlan | null> | null,
  /** The next draft read's answer, where a test holds it back; null, `server` at once. */
  draftRead: null as Promise<PlanDraft> | null,
  /** The draft as the server keeps it. */
  server: null as PlanDraft | null,
  /** The part's estimate, for the summary's figures and Stock section; null, never in. */
  estimate: null as EstimateStatePayload | null,
  /** The part's figures could not be read. */
  estimateError: null as Error | null,
  /** What the page lends the status controls, as last lent. */
  handle: null as PlanPageHandle | null,
  /** How the server answers the next save, in place of taking it. */
  refuse: null as Error | null,
  /** What keeps the next save from moving the part on, where a test says so: it stays in Plan Part. */
  blocked: null as ApplyBlocked | null,
  /** Told that the quote should read the part again. */
  onChanged: vi.fn(),
  /** The Results banner's asks of Toolpath. */
  retry: vi.fn(async (_partId: string) => ({ jobId: 'j1' })),
  recalculate: vi.fn(async (_partId: string) => ({ jobId: 'j2' })),
  /** The page's move of the part: Review, Edit Plan, Approve Plan. */
  move: vi.fn(async (_partId: string, _stage: string) => null),
  /** An estimate without times, as Approve Plan asks for one of a part Toolpath is still planning. */
  withoutTimes: vi.fn(async (_partId: string, _unsend: boolean) => ({}) as EstimateStatePayload),
  /** The answer to whether a sent quote may be unsent by a move. */
  unsend: true,
  /** The workspace's tool libraries, for the part details' tool crib. */
  libraries: [] as Array<ImplicitToolLibrarySummary>,
  /** The workspace's uploaded tool libraries, for the same crib. */
  explicitLibraries: [] as Array<ExplicitToolLibrarySummary>,
  /** The workspace's materials and machines, for the part details' pickers. */
  materials: [] as Array<MaterialSummary>,
  machines: [] as Array<MachineProfileSummary>,
  /** How many reads of the machines fail before one is answered. */
  machinesFail: 0,
  /** The workspace's DFM rule sets, for the part details' rule set picker. */
  ruleSets: [] as Array<DfmRuleSetSummary>,
  /** The part's assembly, where a test opens the page in part mode; null, a part alone ×1. */
  assembly: null as AssemblyContext | null,
  /** The part ids whose reports were read: the page itself reads none, its viewer and shell do. */
  reports: [] as Array<string>,
  /** The directions the page asked Toolpath to analyze, in order. */
  asked: [] as Array<{ x: number; y: number; z: number }>,
  /** How each ask of Toolpath is answered; null, never: Toolpath still analyzing, as long as a test looks. */
  answerDirections: null as (() => Promise<{ directionsPending: boolean }>) | null,
  /** The machines of each tilt analysis the page asked for, in order. */
  tilts: [] as Array<ReadonlyArray<string>>,
  /** How each tilt ask is answered; null, never. */
  answerTilt: null as (() => Promise<{ directionsPending: boolean }>) | null,
  /** The row colours saved on the part, as the server keeps them, and each save asked, in order. */
  rowColors: [] as Array<{ row: string; color: number }>,
  rowColorSaves: [] as Array<{ row: string; color: number | null; from?: string }>,
  /** The assembly's one Apply, as the server takes it. */
  together: vi.fn(async (_id: string, parts: ReadonlyArray<AssemblyApplyPart>) => ({
    stage: 'review' as PartStage,
    parts: parts.map((each) => ({ ...each, editedAt: null, changed: true })),
  })),
  /** The assembly's file's bodies, for the stock body picker. */
  bodies: [] as Array<AssemblyBody>,
  /** The workspace's stock profiles: none, unless a test gives some. */
  stockProfiles: [] as Array<StockProfileSummary>,
  /**
   * The workspace's processes, for the part details' process picker: none, unless a test gives
   * some.
   */
  processes: [] as Array<ApiModule.ProcessSummary>,
  /** The part's feature sheets, by lower-cased tag: none, unless a test says what they flag. */
  sheets: {} as FeatureSheets,
  /** The sheets read's answer, where a test holds it back; null, `sheets` at once. */
  sheetsRead: null as Promise<{ sheets: FeatureSheets }> | null,
}))

// Memoized, as the viewer is: drawn again only when a prop changes, each time counted.
vi.mock('../estimate/part-viewer', async () => {
  const { memo } = await vi.importActual<typeof ReactModule>('react')
  return {
    PartViewer: memo((props: PartViewerProps) => {
      stub.viewer = props
      stub.viewerRenders += 1
      const { onReport, reportKey } = props
      // Read again as its version moves on, as the viewer reads it; held back where a test asks.
      useEffect(() => {
        if (stub.noModel) {
          return
        }
        const land = () => onReport?.(stub.model ?? MODEL, reportKey)
        if (stub.holdReports) {
          stub.landReport = land
        } else {
          land()
        }
      }, [onReport, reportKey])
      // Nothing is said over the part: the page's messages are in the left panel's head. The real
      // viewer's bar (`ViewerTools`) is marked for the tours; the stand-in only carries the mark.
      return stub.toolbar ? <div data-tour="viewer-tools" /> : null
    }),
  }
})
// The report is the model as read; the features the page leaves out go from it, as the package's do.
vi.mock('@toolpath/viewer/engine', () => ({
  normalizePartReport: (
    report: typeof MODEL,
    options?: { withoutFeatures?: ReadonlyArray<string> },
  ) => {
    const out = new Set(options?.withoutFeatures ?? [])
    return out.size === 0
      ? report
      : { ...report, features: report.features.filter((f) => !out.has(f.tag.toLowerCase())) }
  },
}))
// The viewer package's pure helpers, without the three.js it brings along.
vi.mock('@toolpath/viewer', () => {
  const same = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
    a.x === b.x && a.y === b.y && a.z === b.z
  return {
    // No wait for a second click, so a click on the part lands on the next task.
    DOUBLE_TAP_MS: 0,
    // As many as the viewer's, each its index + 1, as `directionColor` gives it.
    DIRECTION_COLORS: Array.from({ length: 18 }, (_, index) => index + 1),
    directionColor: (index: number) => index + 1,
    directionIndexOf: (
      model: { candidateDirections: Array<{ x: number; y: number; z: number }> },
      direction: { x: number; y: number; z: number },
    ) => model.candidateDirections.findIndex((each) => same(each, direction)),
    activeDirectionOf: (
      model: {
        candidateDirections: Array<{ x: number; y: number; z: number }>
        tiltDirections?: Array<{ x: number; y: number; z: number }>
      },
      direction: { x: number; y: number; z: number },
    ) => {
      const candidate = model.candidateDirections.findIndex((each) => same(each, direction))
      const tilt = (model.tiltDirections ?? []).findIndex((each) => same(each, direction))
      return candidate >= 0 ? candidate : tilt >= 0 ? model.candidateDirections.length + tilt : null
    },
  }
})
vi.mock('../api', async (original) => {
  const api = await original<typeof ApiModule>()
  return {
    ...api,
    fetchEnginePlan: async () => stub.planRead ?? stub.plan,
    fetchPartEstimate: () =>
      stub.estimateError
        ? Promise.reject(stub.estimateError)
        : stub.estimate
          ? Promise.resolve(stub.estimate)
          : new Promise(() => undefined),
    // The accepted run's stock: never in, so Review Plan draws none.
    fetchPlaybackArtifacts: () => new Promise(() => undefined),
    // The part details' pickers: a shop with no stock profiles, materials, machines or libraries.
    stockProfileApi: { ...api.stockProfileApi, list: async () => stub.stockProfiles },
    processApi: { ...api.processApi, list: async () => stub.processes },
    materialApi: { ...api.materialApi, list: async () => stub.materials },
    machineProfileApi: {
      ...api.machineProfileApi,
      list: async () => {
        if (stub.machinesFail > 0) {
          stub.machinesFail -= 1
          throw new Error('The machines could not be read.')
        }
        return stub.machines
      },
    },
    implicitToolLibraryApi: { ...api.implicitToolLibraryApi, list: async () => stub.libraries },
    explicitToolLibraryApi: {
      ...api.explicitToolLibraryApi,
      list: async () => stub.explicitLibraries,
    },
    dfmRuleSetApi: { ...api.dfmRuleSetApi, list: async () => stub.ruleSets },
    fetchPlanDraft: async () => stub.draftRead ?? structuredClone(stub.server!),
    // The Feature section's reads: the test's sheets, and no datasheet, are enough for its details.
    fetchFeatureSheets: async () => stub.sheetsRead ?? { sheets: stub.sheets },
    fetchFeatureDatasheet: async () => ({ datasheet: null }),
    retryPart: (partId: string) => stub.retry(partId),
    // Parts' reports, as the server serves them.
    fetchPartReport: async (partId: string) => {
      stub.reports.push(partId)
      return { partId, regions: [{ triangleEnd: 4 }], meshTriangleCount: 4 }
    },
    recalculatePartPlan: (partId: string) => stub.recalculate(partId),
    // Asked and, unless a test answers, never answered.
    requestDirections: (
      _partId: string,
      directions: ReadonlyArray<{ x: number; y: number; z: number }>,
    ) => {
      stub.asked.push(...directions)
      return stub.answerDirections?.() ?? new Promise(() => undefined)
    },
    requestTilt: (_partId: string, machineProfileIds: ReadonlyArray<string>) => {
      stub.tilts.push(machineProfileIds)
      return stub.answerTilt?.() ?? new Promise(() => undefined)
    },
    setRowColor: async (_partId: string, row: string, color: number | null, from?: string) => {
      stub.rowColorSaves.push(from === undefined ? { row, color } : { row, color, from })
      const others = stub.rowColors.filter((each) => each.row !== row && each.row !== from)
      stub.rowColors = color === null ? others : [...others, { row, color }]
      return { rowColors: stub.rowColors }
    },
    applyAssemblyPlans: (id: string, parts: ReadonlyArray<AssemblyApplyPart>) =>
      stub.together(id, parts),
    fetchAssemblyBodies: async () => stub.bodies,
    moveAssemblyStage: (assemblyId: string, stage: PartStage) => stub.move(assemblyId, stage),
    estimateWithoutTimes: (partId: string, _mode: string, { unsend }: { unsend: boolean }) =>
      stub.withoutTimes(partId, unsend),
    savePlanDraft: async (_partId: string, draft: PlanDraft) => {
      if (stub.refuse) {
        const refusal = stub.refuse
        stub.refuse = null
        throw refusal
      }
      stub.server = { ...structuredClone(draft), version: stub.server!.version + 1, changed: true }
      // Applied, the part moves on to Review Plan with the save; the quote is read again for it.
      if (stub.blocked) {
        const blocked = stub.blocked
        stub.blocked = null
        return { ...stub.server, stage: 'setup' as const, blocked }
      }
      return { ...stub.server, stage: 'review' as const }
    },
  }
})
// No stock mesh; its one callback the same function each render, as the hook's own is.
vi.mock('../viewer/use-stock-artifacts', () => {
  const artifacts = {
    glb: null,
    key: null,
    scope: null,
    onDecodeError: () => undefined,
    status: null,
  }
  return { useStockArtifacts: () => artifacts }
})
vi.mock('./plan-page-bridge', async (original) => ({
  ...(await original<typeof PlanPageBridgeModule>()),
  useLendPlanPage: (lent: PlanPageHandle) => {
    stub.handle = lent
  },
}))
// The lanes' flags, read from the server: none.
vi.mock('../quotes/part-flags', () => ({
  usePartFlags: () => ({ flags: new Set<string>(), set: vi.fn() }),
}))
vi.mock('./update-plan', () => ({
  useAskUnsend: () => async () => true,
  // The page's own move, through the handle it lent: as the lanes move it.
  useStageOptions: () => () => ({ planPage: stub.handle, askUnsend: async () => stub.unsend }),
}))

const PART = {
  id: 'p1',
  assemblyId: 'a1',
  assemblyName: 'Bracket assembly',
  assemblyDefaults: { machineProfileId: null, toolCrib: [], workholding: null },
  name: 'Bracket',
  size: null,
  stockVersion: 0,
  machineProfileName: null,
  material: null,
  stage: 'setup',
  state: { kind: 'priced', review: 'new', edited: false },
  plan: 'available',
  estimate: 'available',
  directionsVersion: 0,
} as unknown as PartSummary
/** The part with its inputs changed since they were planned: no plan of them as they stand. */
const CHANGED = {
  ...PART,
  state: { kind: 'priced', review: 'new', edited: true },
  plan: 'not-requested',
  estimate: 'not-requested',
} as unknown as PartSummary
/** An estimate with no times yet and automatic stock: enough for the summary's inputs. */
const ESTIMATE = {
  revisionId: 'r1',
  stock: { policy: null, profileId: null, version: 1 },
  baseline: null,
  locked: false,
  sizeMm: null,
  material: null,
  machineProfile: null,
  toolCrib: [],
  state: PART.state,
  dfm: null,
} as unknown as EstimateStatePayload

/** The tray's Not machined row, the Results tree's alone. */
const listButton = () =>
  within(resultsTree()!).getByRole('button', { name: /^Not machined by Toolpath/ })

/**
 * The part as the server sends it: its results' token moved with what it stands at, as
 * `resultsVersionOf` moves it — an Apply saved among it, whose run the server sends — unless a
 * test names one.
 */
const asSent = (
  part: Omit<PartSummary, 'resultsVersion'> & { resultsVersion?: string },
): PartSummary => ({
  ...part,
  resultsVersion:
    part.resultsVersion ??
    JSON.stringify([
      part.state,
      part.plan,
      part.estimate,
      part.planned,
      part.stockVersion,
      stub.server?.version ?? null,
    ]),
})

/** The top bar's Help menu beside the page, with the tours it starts: off unless a test asks. */
let withHelp = false
const page = (locked: boolean, part = PART) => (
  <MemoryRouter initialEntries={['/quotes/q1/assemblies/a1/plan?part=p1']}>
    <Dialog.Provider>
      <UnitsProvider>
        <AnnouncerProvider>
          <TourProvider enabled={withHelp}>
            {withHelp ? <HelpButton /> : null}
            <PartPlan
              part={asSent(part)}
              locked={locked}
              onChanged={stub.onChanged}
              assembly={stub.assembly ?? undefined}
            />
          </TourProvider>
        </AnnouncerProvider>
      </UnitsProvider>
    </Dialog.Provider>
  </MemoryRouter>
)
/** The app's live region says `text` to screen readers, once its batch is out. */
const expectAnnounced = (text: string) =>
  waitFor(() => expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(text))
/** The view toggle over the viewer: Selected, Directions, DFM and Not Machined, as offered. */
const viewToggle = () => screen.queryByLabelText('Part view')
const viewItem = (label: string) => {
  const toggle = viewToggle()
  return toggle ? within(toggle).queryByRole('button', { name: label }) : null
}
/** The view the toggle shows now. */
const viewShown = () =>
  ['Selected', 'Directions', 'Rules', 'Not Machined'].find(
    (label) => viewItem(label)?.getAttribute('aria-pressed') === 'true',
  ) ?? null
/** Why the toolbar's Arrows is greyed with no setup or frame open to draw but under Directions. */
const NO_ARROWS = 'No setup or frame open: open one, or view by Directions'
/** Choose a view on the toggle, unless it is the one shown: a two-way toggle flips on any press. */
const chooseView = (label: string) => {
  if (viewShown() !== label) {
    fireEvent.click(viewItem(label)!)
  }
}
/** A view as an on/off button: pressed while shown, and pressed again it goes to Selected. */
const viewButton = (label: string) =>
  viewItem(label)
    ? {
        pressed: viewShown() === label,
        onClick: () => chooseView(viewShown() === label ? 'Selected' : label),
      }
    : undefined
const directionsButton = () => viewButton('Directions')
const dfmButton = () => viewButton('Rules')
/** The page as last shown: the part and lock it was given, to show it again with one thing moved. */
let shown: { rerender: (ui: ReactElement) => void; locked: boolean; part: PartSummary }
/**
 * Whether direction colours are turned on for the test. The page opens on Selected (D-75), and most
 * tests read pins and setups from the paint: with it bare, a test that a face is not pinned would pass
 * for the wrong reason. `openPage({ paintDefaults: true })` leaves the paint as the page opens it.
 */
let showPinPaint = true
/**
 * Press Direction colours where they are off, for a test that reads pins and setups from the paint.
 * A test that reads red or flags opens with `paintDefaults` and chooses DFM or Not Machined.
 */
const turnOnDirectionColours = () => {
  const directions = directionsButton()
  if (showPinPaint && directions && !directions.pressed) {
    act(() => directions.onClick())
  }
}
/**
 * Move the part to a stage, as the lanes would: the view is the stage — Plan Part the
 * constraints, Review Plan the results. The part view stays as it was (D-77); this turns direction
 * colours on where they are off, unless the test asked for the paint as the page opens it
 * (`showPinPaint`).
 */
const atStage = (stage: PartStage) => {
  shown.part = { ...shown.part, stage }
  shown.rerender(page(shown.locked, shown.part))
  turnOnDirectionColours()
}
/** Show the part as it now stands — a run started, a plan landed — at the stage it is in. */
const showPart = (part: PartSummary, locked = shown.locked) => {
  shown = { ...shown, part: { ...part, stage: shown.part.stage }, locked }
  shown.rerender(page(locked, shown.part))
}
/**
 * Open the page, once coverage is known: the Results tree's Not machined row says how many
 * features are left, which is read in Review Plan; then the part is moved to `stage` — Setup
 * Part, where most tests work, unless said otherwise. `mountAt` is the stage it first renders at:
 * from Plan Part there is no such row, so no count to wait for.
 */
type OpenPageOptions = {
  locked?: boolean
  part?: PartSummary
  plan?: EnginePlan | null
  draft?: PlanDraft
  count?: number
  estimate?: EstimateStatePayload | null
  stage?: PartStage
  paintDefaults?: boolean
  mountAt?: PartStage
}
const openPage = async ({
  locked = false,
  part = PART,
  plan = PLAN,
  draft = draftOf(),
  count = 3,
  // Review Plan shows the plan with its checks: an estimate read, unless a test holds it back.
  estimate = ESTIMATE,
  stage = 'setup',
  paintDefaults = false,
  mountAt = 'review',
}: OpenPageOptions = {}) => {
  showPinPaint = !paintDefaults
  stub.plan = plan
  stub.server = draft
  stub.estimate = estimate
  const first = { ...part, stage: mountAt }
  const rendered = render(page(locked, first))
  shown = { rerender: rendered.rerender, locked, part: first }
  // Review Plan shows its results, and so the count, once Toolpath is done and they are read.
  if (mountAt === 'review' && !isWaiting(part.state) && estimate !== null && !stub.estimateError) {
    await waitFor(() =>
      expect(listButton()).toHaveAttribute('aria-label', `Not machined by Toolpath, ${count}`),
    )
  } else {
    await waitFor(() => expect(stub.viewer).not.toBeNull())
  }
  if (stage !== mountAt) {
    atStage(stage)
  } else {
    turnOnDirectionColours()
  }
  if (stage === 'setup') {
    await waitFor(() =>
      expect(within(planTree()).getByRole('button', { name: /^Ignore, / })).toBeInTheDocument(),
    )
  }
  return rendered
}
/** Open the Not machined list from its row, which is the Results tree's: in Review Plan. */
const showList = () => {
  atStage('review')
  fireEvent.click(listButton())
}
const openList = async (options?: Parameters<typeof openPage>[0]) => {
  await openPage({ ...options, stage: 'review' })
  fireEvent.click(listButton())
}

const ownersOf = (region: number) =>
  (stub.model ?? MODEL).features.filter((f) => f.regionIdxs.includes(region)).map((f) => f.tag)
const pick = (region: number): PartPick =>
  ({
    region,
    owners: ownersOf(region),
    ranked: ownersOf(region),
    best: ownersOf(region)[0] ?? null,
    doubled: false,
    modifiers: { secondary: false },
  }) as unknown as PartPick
/** A click on a face whose own axis, as the viewer reads it, is `direction` (D-48). */
const facePick = (
  region: number,
  direction: { x: number; y: number; z: number } | null,
  kind: 'plane' | 'round' = 'plane',
): PartPick => ({ ...pick(region), faceAxis: direction ? { kind, direction } : null })
/** A right click on a face, which the viewer tells from a right drag as it does a left click. */
const rightPick = (region: number): PartPick =>
  ({ ...pick(region), modifiers: { secondary: true } }) as unknown as PartPick

const viewer = () => stub.viewer!
/** A single click on the part, which lands once the (mocked, empty) double-click window passes. */
const clickPart = async (at: PartPick) => {
  act(() => viewer().onPickFeature?.(at))
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
}
const red = () =>
  (viewer().regionHighlights ?? [])
    .filter((each) => each.color === UNMACHINED_FACE_COLOR)
    .map((each) => each.region)
    .sort((a, b) => a - b)
/** How a face is painted on the model, or undefined where it is bare. */
const paintOf = (region: number) =>
  (viewer().regionHighlights ?? []).find((each) => each.region === region)
/** The faces painted in a folder's colour: pins. */
const painted = () =>
  (viewer().regionHighlights ?? [])
    .filter(
      (each) =>
        each.color !== UNMACHINED_FACE_COLOR &&
        each.color !== DONE_COLOR &&
        each.color !== OTHER_FOLDER_COLOR,
    )
    .map((each) => each.region)
/** The faces hatched across in another folder's colour. */
const hatched = () => (viewer().regionHatches ?? []).map((each) => each.region)
/** An Adopt row's name, staged to come in (`add`) or go (`remove`): matched on its row. */
const staged = (op: 'add' | 'remove', label: string) => (text: string, element: Element | null) =>
  text === label && element?.closest(`li[data-op="${op}"]`) != null

/** A staging box's overlaps, opened, each from › to as a screen reader hears it. */
const overlapsIn = (label: string) =>
  within(within(screen.getByRole('group', { name: label })).getByRole('list', { name: 'Overlaps' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent.replace(/\s+/g, ' ').trim())

/** The faces painted as pinned: a folder's colour in full. */
const pinnedRegions = () =>
  (viewer().regionHighlights ?? [])
    .filter((each) => (each.weight ?? 0) >= 0.8)
    .map((each) => each.region)
const panel = () => screen.getByRole('region', { name: /^Not machined ·/ })
/** The Results tree, Review Plan's; null in Plan Part. */
const resultsTree = () => document.querySelector<HTMLElement>('[data-results-tree]')
/** The Plan Part constraints tree, separate from the viewer and its detail panels. */
const planTree = () => {
  const tree = document.querySelector<HTMLElement>('[data-plan-tree]')
  expect(tree).not.toBeNull()
  return tree!
}
/** The colour a tree row's icon is drawn in, the row found by its name's button. */
const glyphColor = (button: HTMLElement) =>
  button.closest('div')!.querySelector<SVGElement>('svg[style]')?.style.color
const treeGlyphColor = (name: string) =>
  glyphColor(
    within(planTree())
      .getAllByRole('button', { name })
      .find((each) => each.closest('[data-folder-row]'))!,
  )
const resultGlyphColor = (name: string) =>
  glyphColor(within(resultsTree()!).getByRole('button', { name }))
/** The rows' openers, in order. */
const rows = () => [...panel().querySelectorAll<HTMLElement>('[data-row-opener]')]
const row = (name: RegExp) => within(panel()).getByRole('button', { name })
/** The list's open row — the selected feature's, pressed — or null with none. */
const openRow = () => panel().querySelector<HTMLElement>('[data-row-opener][aria-pressed="true"]')
/** What an element's `aria-describedby` says of it. */
const descriptionOf = (element: HTMLElement) =>
  document.getElementById(element.getAttribute('aria-describedby') ?? '')
/** What a folder's row says the page changed in it by itself, or null. */
const changedNote = (folderId: string) =>
  document.querySelector(`[data-setup-row="${folderId}"] [data-changed-note]`)?.textContent ?? null
/** What the Plan page's messages say, at the head of the left panel: '' while they say nothing. */
const messages = () => document.getElementById('plan-messages')?.textContent ?? ''
/** The page's messages as alerts: an action that failed, or a refusal, said at once. */
const messageAlerts = () => within(document.getElementById('plan-messages')!).getAllByRole('alert')
/** The actions bar at the viewer's upper right: Undo, Redo, Discard and Apply, on every page. */
const actionsBar = () => screen.getByRole('toolbar', { name: 'Actions' })
const action = (name: string | RegExp) => within(actionsBar()).getByRole('button', { name })
/** Apply, or "Applying…" while the save is out. */
const applyButton = () => action(/^Apply/)
const discardButton = () => action('Discard')
/** Review, in Apply's place while nothing is held: the move to Review Plan. */
const reviewButton = () => within(actionsBar()).queryByRole('button', { name: 'Review' })
/** Apply, if shown: null while Review stands in its place. */
const applyShown = () => within(actionsBar()).queryByRole('button', { name: /^Apply/ })
/** Nothing is held: Discard is greyed, and the way on reads Review, not Apply. */
const expectNothingHeld = () => {
  expect(discardButton()).toBeDisabled()
  expect(applyShown()).toBeNull()
  expect(reviewButton()).toBeInTheDocument()
}
const undoButton = () => action('Undo')
const redoButton = () => action('Redo')
/** An action is greyed, its tooltip saying why: opened from its trigger, the span around it. */
const expectGreyed = async (button: HTMLElement, reason: string | RegExp) => {
  expect(button).toBeDisabled()
  const trigger = button.closest('[data-trigger]')!
  fireEvent.mouseEnter(trigger)
  expect((await screen.findAllByText(reason)).length).toBeGreaterThan(0)
  fireEvent.mouseLeave(trigger)
}
/** Show the part's details: as Plan Part opens, else by pressing its row (D-28). */
const showPartDetails = (name = 'Bracket') => {
  if (!partDetails(name)) {
    fireEvent.click(within(planTree()).getByRole('button', { name }))
  }
}
/** The part's details card, the right column's with nothing else open; null otherwise. */
const partDetails = (name = 'Bracket') =>
  screen.queryByRole('complementary', { name: `${name} details` })
/** The part's details card, unfolded by its header where it is folded. */
const openedPartDetails = (name = 'Bracket') => {
  const card = partDetails(name)!
  const header = within(card).queryByRole('button', {
    name: new RegExp(`^${name}`),
    expanded: false,
  })
  if (header) {
    fireEvent.click(header)
  }
  return within(card)
}
/** A DFM flag's hit: an L/D to top of part of 10 past a rule of 8. */
const LD_HIT = {
  rule: { ...makeRule('feature', 'hole', 'ld', 'mm', { id: 'r', value: 8 }), setId: 's' },
  metric: 'ld',
  value: 10,
  over: 1.25,
}
/** An estimate whose DFM check flags the planned face: one rule broken, by one feature. */
const FLAGGED = {
  ...ESTIMATE,
  dfm: {
    rulesKey: 'r',
    checkedAt: '2026-01-01',
    geometry: true,
    checked: { rules: 1, sets: 1 },
    flags: [
      {
        key: 'planned',
        target: 'feature',
        label: 'Face',
        tag: 'planned',
        tags: ['planned'],
        color: 'yellow',
        hits: [LD_HIT],
      },
    ],
    stale: false,
  },
} as unknown as EstimateStatePayload
/** FLAGGED as accepted from the plan's own run: the flags are of the plan in hand. */
const ACCEPTED = {
  ...FLAGGED,
  artifactRun: { planId: 'plan-1', jobId: 'job-1' },
} as EstimateStatePayload
/** The DFM list's row of the planned face's flag, while the list shows. */
const flagRow = () => openedPartDetails().queryByRole('button', { name: 'Face' })
/** Open the DFM list's one rule, so its rows show: rules are folded at first. */
const openDfmRule = () => {
  const heading = openedPartDetails().getByRole('button', { name: /^\d+ · / })
  if (heading.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(heading)
  }
}
/**
 * The right column's bottom section, always there: the selected feature — the picker, or its
 * details — or its prompt.
 */
const featureSection = () => screen.getByRole('region', { name: 'Feature' })
/** Where the Feature section says its feature is: its status's tooltip, as the pointer comes to it. */
const expectWhere = async (text: string | RegExp) => {
  const trigger = featureSection().querySelector('[data-where]')!.closest('[data-trigger]')!
  fireEvent.mouseEnter(trigger)
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0)
  fireEvent.mouseLeave(trigger)
}
/** The section's prompt, with nothing selected. */
const featurePrompt = () => within(featureSection()).getByText(/^Click the part or a row/)
/** A heading of the selected feature's details, by the feature's name; null where none shows. */
const featureHeading = (name: RegExp) => within(featureSection()).queryByRole('heading', { name })
/** The regions Plan Part paints orange: selected, or staged to add (D-37). */
const orangeRegions = () =>
  (viewer().regionHighlights ?? [])
    .filter((each) => each.color === 0xf97316 && each.weight === 0.85)
    .map((each) => each.region)
    .sort((a, b) => a - b)
/** The regions Review Plan paints blue under DFM: what is selected there (D-78). */
const blueRegions = () =>
  (viewer().regionHighlights ?? [])
    .filter((each) => each.color === 0x2563eb && each.weight === 0.85)
    .map((each) => each.region)
    .sort((a, b) => a - b)
/** The regions hatched orange: staged to come out (D-37). */
const hatchedOrange = () =>
  (viewer().regionHatches ?? [])
    .filter((each) => each.color === 0xf97316)
    .map((each) => each.region)
    .sort((a, b) => a - b)
/** The regions hover lights light orange: what a click would take. */
const hoverLit = () =>
  (viewer().regionHighlights ?? [])
    .filter((each) => each.color === 0xffb066)
    .map((each) => each.region)
    .sort((a, b) => a - b)
/** Open the folder, where a click on the part pins. */
const openFolder = () =>
  fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
/** Folder 1's card, or null where it is closed. */
const folderCard = () => screen.queryByRole('region', { name: 'Folder 1 details' })
/** Open the Ignore tray from its row in the tree. */
const openIgnoreTray = () =>
  fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
/** The right column's footer button by name: Confirm, Create feature, Save, Leave 3 to Toolpath… */
const footerButton = (name: string | RegExp) => screen.getByRole('button', { name })
/**
 * Add setup's Confirm, in the new setup's box: the setup it adds opens on its card, to be worked on
 * (D-54, D-87), the picking over.
 */
const addSetupAndOpen = (name = 'Setup 1') => {
  const box = () => within(screen.getByRole('region', { name: `${name} details` }))
  fireEvent.click(box().getByRole('button', { name: 'Add setup' }))
  expect(box().queryByRole('button', { name: 'Add setup' })).toBeNull()
  expect(
    within(planTree()).getByRole<HTMLInputElement>('radio', { name: `Make ${name} active` })
      .checked,
  ).toBe(true)
}
/**
 * Adopt the feature at a region into Folder 1, open: staged by a click, then Confirm, which closes
 * the card; opened again to go on from there.
 */
const adoptAt = async (region: number) => {
  await clickPart(pick(region))
  fireEvent.click(footerButton('Confirm'))
  expect(folderCard()).toBeNull()
  openFolder()
}
/**
 * Pin the pocket into Folder 1 from Plan Part: the folder active, Adopt stages it, Confirm, which
 * closes the card.
 */
const pinPocket = async () => {
  atStage('setup')
  openFolder()
  await clickPart(pick(2))
  expect(
    within(screen.getByRole('group', { name: 'Adopt' })).getByText(staged('add', 'Pocket')),
  ).toBeInTheDocument()
  fireEvent.click(footerButton('Confirm'))
  await waitFor(() => expect(discardButton()).not.toBeDisabled())
  expect(folderCard()).toBeNull()
}
/** A Shift-click on a face: the whole feature, where the place takes regions (D-31). */
const shiftPick = (region: number): PartPick =>
  ({ ...pick(region), modifiers: { secondary: false, shift: true } }) as unknown as PartPick
/** Ignore the pocket from Plan Part: the Ignore tray, a Shift-click takes its regions, Confirm. */
const ignorePocket = async () => {
  atStage('setup')
  openIgnoreTray()
  await clickPart(shiftPick(2))
  fireEvent.click(footerButton('Ignore 2 regions'))
  await waitFor(() => expect(discardButton()).not.toBeDisabled())
  // Confirm closes the tray; opened again, it selects what it ignores (D-62).
  expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
  openIgnoreTray()
}
/**
 * Click Apply, from Plan Part, and wait for the server to have taken it. The server moves the
 * part on to Review Plan with the save, which the page shows at once, ahead of the quote being
 * read again (`atStage('review')` is the summary catching up).
 */
const clickApply = async () => {
  const was = stub.server!.version
  atStage('setup')
  fireEvent.click(applyButton())
  await waitFor(() => expect(stub.server!.version).toBe(was + 1))
}
/**
 * Apply what is held and — the part having moved on to Review Plan with the save — bring it back
 * to Plan Part, where what a test checks next is.
 */
const applyPlan = async () => {
  await clickApply()
  atStage('review')
  atStage('setup')
}

beforeEach(() => {
  withHelp = false
  showPinPaint = true
  stub.viewer = null
  stub.viewerRenders = 0
  stub.model = null
  stub.noModel = false
  stub.holdReports = false
  stub.landReport = null
  stub.toolbar = false
  stub.planRead = null
  stub.draftRead = null
  stub.handle = null
  stub.estimateError = null
  stub.refuse = null
  stub.blocked = null
  stub.onChanged.mockClear()
  stub.move.mockClear()
  stub.withoutTimes.mockClear()
  stub.unsend = true
  stub.libraries = []
  stub.explicitLibraries = []
  stub.materials = []
  stub.machines = []
  stub.machinesFail = 0
  stub.ruleSets = []
  stub.assembly = null
  stub.reports = []
  stub.asked = []
  stub.answerDirections = null
  stub.tilts = []
  stub.answerTilt = null
  stub.rowColors = []
  stub.rowColorSaves = []
  stub.together.mockClear()
  stub.bodies = []
  stub.stockProfiles = []
  stub.processes = []
  forgetAssemblyModels()
  stub.sheets = {}
  stub.sheetsRead = null
})

describe('the Results view', () => {
  const setupRow = (name: string) => within(resultsTree()!).getByRole('button', { name })
  /** Toolpath's plan with the pocket planned in its setup, roughed by a pass, and never finished. */
  const ROUGHED = planOf([
    {
      idx: 0,
      direction: up,
      statedSetup: 0,
      unmachined: ['c0ffee'],
      actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'c0ffee'] }],
    },
  ])
  /** The estimate's times for that plan: one pass, timed. */
  const TIMED = {
    ...ESTIMATE,
    baseline: {
      partId: 'p1',
      planId: 'plan-1',
      setups: [
        {
          idx: 0,
          actions: [
            { actionId: 'a', idx: 0, toolName: 'T1', featureTags: ['planned'], machiningTime: 90 },
          ],
        },
      ],
    },
  } as unknown as EstimateStatePayload

  it('is the view in Review Plan, the Constraints view in Plan Part: the stage, with no toggle', async () => {
    await openPage({ stage: 'review' })
    expect(resultsTree()).not.toBeNull()
    expect(screen.queryByRole('radio', { name: 'Make Folder 1 active' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add setup' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^(Constraints|Results)$/ })).toBeNull()
    atStage('setup')
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }),
    ).toBeInTheDocument()
    expect(resultsTree()).toBeNull()
    expect(screen.queryByRole('button', { name: /^(Constraints|Results)$/ })).toBeNull()
  })

  it('offers explosion data only in Review Plan, even when other stages retain a calculated plan', async () => {
    await openPage({ stage: 'setup', estimate: ACCEPTED })
    await waitFor(() => expect(stub.viewer?.explodeRuleTags).toEqual(['planned']))
    expect(stub.viewer!.explodePlan).toBeNull()
    atStage('review')
    expect(stub.viewer!.explodePlan?.orientations[0]?.featureTags).toEqual(['planned'])
    atStage('estimate')
    expect(stub.viewer!.explodePlan).toBeNull()
    atStage('review')
    expect(stub.viewer!.explodePlan).not.toBeNull()
    atStage('setup')
    expect(stub.viewer!.explodePlan).toBeNull()
  })

  it.each([false, true])(
    'waits for evaluated rules before offering explosion data (stale: %s)',
    async (stale) => {
      await openPage({
        stage: 'review',
        estimate: { ...ACCEPTED, dfm: stale ? { ...ACCEPTED.dfm!, stale: true } : null },
      })
      expect(stub.viewer!.explodePlan).toBeNull()
    },
  )

  it('shows no plan with checks of another run: neither explodes nor picks, and Retry reads both again', async () => {
    // A plan read of one run, the checks of the run before: not shown together.
    stub.plan = PLAN
    stub.server = draftOf()
    stub.estimate = { ...ACCEPTED, artifactRun: { planId: 'plan-0', jobId: 'job-0' } }
    const rendered = render(page(false, { ...PART, stage: 'review' }))
    shown = { rerender: rendered.rerender, locked: false, part: { ...PART, stage: 'review' } }
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('from different calculations'),
    )
    expect(resultsTree()).toBeNull()
    expect(viewer().explodePlan).toBeNull()
    expect(viewer().onPickFeature).toBeUndefined()
    expect(action('Approve Plan')).toBeDisabled()
    // Read again, of one run: shown.
    stub.estimate = ACCEPTED
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(resultsTree()).not.toBeNull())
    expect(viewer().onPickFeature).toBeDefined()
    expect(action('Approve Plan')).not.toBeDisabled()
  })

  it('asks Toolpath for nothing as Review Plan switches the exploded view and inspects its pieces', async () => {
    await openPage({ stage: 'review', estimate: ACCEPTED })
    await waitFor(() => expect(viewer().explodePlan).not.toBeNull())
    stub.retry.mockClear()
    stub.recalculate.mockClear()
    stub.move.mockClear()
    const saved = stub.server!.version
    // Rules, then an exploded piece inspected, then Plan again.
    act(() => dfmButton()!.onClick())
    expect(dfmButton()!.pressed).toBe(true)
    act(() => viewer().onInspectFeature!({ ...pick(1), best: 'planned', ranked: ['planned'] }))
    // A piece inspected selects its feature and leaves the view (D-77).
    expect(viewShown()).toBe('Rules')
    act(() => dfmButton()!.onClick())
    expect(dfmButton()!.pressed).toBe(false)
    expect(viewer().explodePlan).not.toBeNull()
    expect(stub.retry).not.toHaveBeenCalled()
    expect(stub.recalculate).not.toHaveBeenCalled()
    expect(stub.move).not.toHaveBeenCalled()
    expect(stub.server!.version).toBe(saved)
  })

  it('says in Review Plan that the constraints are not planned yet; Request plan asks for one', async () => {
    await openPage({
      part: CHANGED,
      draft: { ...draftOf(), changed: true },
      stage: 'review',
    })
    expect(screen.getByText('Not planned for these constraints yet.')).toBeInTheDocument()
    expect(screen.getByText('From an earlier version of your constraints.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Request plan' }))
    await waitFor(() => expect(stub.recalculate).toHaveBeenCalledWith('p1'))
    await waitFor(() => expect(stub.onChanged).toHaveBeenCalled())
  })

  it('names each setup by the folder facing its way, with its rows, tools and marks — no times; lists frames left out', async () => {
    const draft = {
      ...draftOf(),
      // One group: each folder a stated setup of it.
      ...planInAViseOf([
        ...foldersOf(draftOf()),
        { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
      ]),
    }
    await openPage({ stage: 'review', plan: ROUGHED, estimate: TIMED, draft, count: 2 })
    expect(screen.getByText('Folder 2')).toBeInTheDocument()
    expect(screen.getByText('left out')).toBeInTheDocument()
    expect(viewer().arrows).toEqual([0])
    expect(viewer().viewDirection).toEqual(up)
    fireEvent.click(setupRow('Folder 1'))
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
    expect(viewer().activeDirection).toBe(0)
    const inSetup = within(setupRow('Folder 1').closest('li')!)
    expect(inSetup.getAllByRole('listitem').map((each) => each.textContent)).toEqual([
      'FaceT1',
      // Roughed, never finished.
      'PocketT1',
    ])
    expect(inSetup.getByLabelText('Not finished')).toBeInTheDocument()
    // Times are the Estimate's: the setup says none, though its pass is timed.
    expect(screen.queryByText('1m 30s')).toBeNull()
  })

  it('names setups by the applied constraints only while the plan is of them: held or changed, Setup N', async () => {
    // Of an earlier version of the constraints: the folder is not what the plan was planned from.
    const { unmount } = await openPage({
      stage: 'review',
      draft: { ...draftOf(), changed: true },
      part: CHANGED,
    })
    expect(setupRow('Setup 1')).toBeInTheDocument()
    expect(screen.queryByText('left out')).toBeNull()
    unmount()
    // Current: named by the folder, the frame no setup faces left out.
    await openPage({
      stage: 'review',
      draft: {
        ...draftOf(),
        // Both in a vise on one machine: one group.
        ...planInAViseOf([
          ...foldersOf(draftOf()),
          { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
        ]),
      },
    })
    expect(setupRow('Folder 1')).toBeInTheDocument()
    expect(screen.getByText('left out')).toBeInTheDocument()
    // Held: an edit is made in Plan Part, and the plan is not of the constraints on the page.
    await pinPocket()
    atStage('review')
    expect(setupRow('Setup 1')).toBeInTheDocument()
    expect(screen.queryByText('left out')).toBeNull()
    // Discarded, nothing is held: the names come back.
    atStage('setup')
    fireEvent.click(discardButton())
    atStage('review')
    expect(setupRow('Folder 1')).toBeInTheDocument()
    expect(screen.getByText('left out')).toBeInTheDocument()
  })

  it('names the setups of a plan just planned only once it and its folders are read, none of the last run’s meanwhile', async () => {
    await openPage({ stage: 'review' })
    expect(setupRow('Folder 1')).toBeInTheDocument()
    // A plan sent: the last run's setups go, a loader in their place.
    showPart({ ...PART, state: { kind: 'updating' }, plan: 'pending' })
    expect(resultsTree()).toBeNull()
    expect(screen.queryByText('Toolpath is planning…')).toBeNull()
    // Planned, then landed: the draft — of the new plan, its folder renamed — is read before the plan.
    let land: (plan: EnginePlan) => void = () => undefined
    stub.planRead = new Promise((resolve) => {
      land = resolve
    })
    stub.server = {
      ...draftOf(),
      ...planOfFolders([{ ...foldersOf(draftOf())[0]!, name: 'Top' }]),
      version: 2,
    }
    showPart({
      ...PART,
      planned: true,
      state: { kind: 'updating' },
      plan: 'pending',
    })
    expect(resultsTree()).toBeNull()
    // Landed as the last run did — the same state, plan and estimate — but another run.
    showPart({ ...PART, resultsVersion: 'job-2' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(resultsTree()).toBeNull()
    // The new plan in, it is named by the folder it was planned from.
    act(() => land({ ...PLAN, jobId: 'job-2' }))
    await waitFor(() => expect(setupRow('Top')).toBeInTheDocument())
  })

  it('says nothing of a setup’s time while it has none', async () => {
    await openPage({ stage: 'review' })
    expect(within(setupRow('Folder 1').closest('li')!).queryByText(/—|pending/)).toBeNull()
  })

  it('names a setup Toolpath added Setup N, and points every setup’s way with none open', async () => {
    await openPage({ stage: 'review', plan: PLAN_WITH_SIDE, count: 2 })
    expect(setupRow('Setup 2')).toBeInTheDocument()
    expect(viewer().arrows).toEqual([0, 1])
  })

  it('points every setup’s way, none open, under Directions only; an open setup’s way under Selected too', async () => {
    await openPage({ stage: 'review', plan: PLAN_WITH_SIDE, count: 2, paintDefaults: true })
    expect(viewShown()).toBe('Selected')
    expect(viewer().arrows).toEqual([])
    // The toolbar's Arrows, with nothing to draw, is greyed and says why (D-88).
    expect(viewer().arrowsOff).toBe(NO_ARROWS)
    fireEvent.click(setupRow('Setup 2'))
    expect(viewer().arrows).toEqual([1])
    expect(viewer().arrowsOff).toBeNull()
    // Closed: nothing open.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(viewer().arrows).toEqual([])
    chooseView('Rules')
    expect(viewer().arrows).toEqual([])
    expect(viewer().arrowsOff).toBe(NO_ARROWS)
    chooseView('Not Machined')
    expect(viewer().arrows).toEqual([])
    expect(viewer().arrowsOff).toBe(NO_ARROWS)
    chooseView('Directions')
    expect(viewer().arrows).toEqual([0, 1])
    expect(viewer().arrowsOff).toBeNull()
  })

  it('leaves Arrows ungreyed while the part’s report is not read: no view to choose, nothing hidden by one (D-88)', async () => {
    stub.noModel = true
    stub.plan = PLAN_WITH_SIDE
    stub.server = draftOf()
    stub.estimate = ESTIMATE
    render(page(false, { ...PART, stage: 'review' }))
    // The results are read: Toolpath's setups are listed, the part's report not yet.
    await waitFor(() => expect(setupRow('Setup 2')).toBeInTheDocument())
    expect(viewToggle()).toBeNull()
    // No setup's way is known without the report: nothing to draw, and nothing for a view to hide.
    expect(viewer().arrows).toEqual([])
    expect(viewer().arrowsOff).toBeNull()
  })

  it('paints what Toolpath machines in its setup’s colour in full and ignored slate under Directions, Not machined red under DFM; the bar meters it', async () => {
    await openPage({
      stage: 'review',
      draft: { ...draftOf(), done: [5], doneKernel: 'k1' },
      count: 2,
    })
    expect(paintOf(1)).toEqual({ region: 1, color: 1, weight: 0.85 })
    expect(paintOf(6)).toEqual({ region: 6, color: 1, weight: 0.85 })
    expect(red()).toEqual([])
    expect(paintOf(5)?.color).toBe(DONE_COLOR)
    act(() => dfmButton()!.onClick())
    expect(red()).toEqual([2, 3, 4])
    // DFM paints DFM alone: the setups and what is ignored are Directions'.
    expect(paintOf(5)).toBeUndefined()
    expect(paintOf(1)).toBeUndefined()
    expect(screen.getByRole('meter')).toBeInTheDocument()
    expect(screen.getByText('1 machined')).toBeInTheDocument()
    expect(screen.getByText('1 region ignored')).toBeInTheDocument()
    expect(screen.getByText('2 not machined')).toBeInTheDocument()
  })

  it('keeps the Not machined row and list to Review Plan: Plan Part lists neither', async () => {
    await openPage()
    expect(screen.queryByRole('button', { name: /^Not machined by Toolpath/ })).toBeNull()
    showList()
    expect(panel()).toBeInTheDocument()
    atStage('setup')
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Not machined by Toolpath/ })).toBeNull()
  })

  it('shows one loader in place of the last results; Approve Plan offers the estimate without times', async () => {
    const pending = { ...PART, state: { kind: 'planning' }, plan: 'pending' } as PartSummary
    const { unmount } = await openPage({ stage: 'review', part: pending, estimate: TIMED })
    expect(await screen.findAllByRole('status', { name: 'Planning…' })).toHaveLength(1)
    expect(screen.queryByText('Toolpath is planning…')).toBeNull()
    expect(resultsTree()).toBeNull()
    // Nothing picked, painted or listed from the last run; the way back stays.
    expect(viewer().onPickFeature).toBeUndefined()
    expect(viewer().regionHighlights).toBeUndefined()
    expect(screen.queryByRole('button', { name: /^Not machined by Toolpath/ })).toBeNull()
    expect(action('Edit Plan')).not.toBeDisabled()
    // Toolpath at work: the move on offers an estimate without its times, as the lanes' does.
    expect(action('Approve Plan')).not.toBeDisabled()
    unmount()
    // Its setups planned, their times on the way: the plan waits with its checks, still loading.
    const planned = { ...pending, planned: true, plan: 'available' } as PartSummary
    await openPage({ stage: 'review', part: planned, estimate: TIMED })
    expect(await screen.findAllByRole('status', { name: 'Planning…' })).toHaveLength(1)
    expect(resultsTree()).toBeNull()
    // Done: the results, as read for it.
    showPart(PART)
    await waitFor(() => expect(setupRow('Folder 1')).toBeInTheDocument())
    expect(screen.queryByRole('status', { name: /plan…$/ })).toBeNull()
  })

  it('says why Toolpath refused the plan, in the person’s terms, with Try again', async () => {
    const failed = {
      ...PART,
      state: {
        kind: 'plan_failed',
        error: 'refused_user_plan: 1 refused: setup 0: FeatureTag(0) is excluded',
      },
      plan: 'failed',
    } as PartSummary
    await openPage({ stage: 'review', part: failed })
    const alert = screen.getByRole('alert')
    expect(within(alert).getByText('Folder 1: FeatureTag(0) is excluded')).toBeInTheDocument()
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(stub.retry).toHaveBeenCalledWith('p1'))
  })

  it('says what to change, with no Try again, where Toolpath failed the plan for good', async () => {
    const failed = {
      ...PART,
      state: { kind: 'plan_failed', error: STOCK_BODY_LOST },
      plan: 'failed',
    } as PartSummary
    await openPage({ stage: 'review', part: failed })
    const alert = screen.getByRole('alert')
    expect(within(alert).getByText(STOCK_BODY_LOST)).toBeInTheDocument()
    expect(within(alert).queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('reads a face in the Feature section as machined in its setup, or not machined, and pins nothing: Review Plan reads', async () => {
    await openPage({ stage: 'review', paintDefaults: true })
    // Red is the DFM view's: Review Plan opens on Selected (D-75).
    chooseView('Rules')
    await clickPart(pick(1))
    // A click on the part selects from the plan and leaves the view (D-77): under DFM the selection
    // is blue, not orange (D-78), its direction's arrow up.
    expect(viewShown()).toBe('Rules')
    const feature = () => within(featureSection())
    await expectWhere('Machined in Folder 1: open it')
    expect(feature().queryByRole('button', { name: /^Pin/ })).toBeNull()
    expect(viewer().selection).toEqual(['planned'])
    expect(blueRegions()).toEqual([1, 6])
    expect(orangeRegions()).toEqual([])
    expect(viewer().arrows).toEqual([0])
    await clickPart(pick(4))
    // Not machined, its status says why in a few words, the rest on the badge's tooltip.
    expect(descriptionOf(feature().getByRole('note', { name: 'Left out' }))).toHaveTextContent(
      /^Left out of the plan\. /,
    )
    expect(feature().queryByText('Not machined')).toBeNull()
    expect(feature().queryByText(/^Not machined: nothing in Toolpath’s plan cuts it/)).toBeNull()
    expect(feature().queryByRole('button', { name: /^Pin/ })).toBeNull()
    expect(blueRegions()).toEqual([4])
    // Under every other view the same selection is orange, over the plan's red too (D-69).
    chooseView('Selected')
    expect(orangeRegions()).toEqual([4])
    expect(blueRegions()).toEqual([])
    expect(stub.handle!.held).toBeNull()
    // In Plan Part, the same face is open, and the feature box offers Pin to… (region plans).
    atStage('setup')
    await clickPart(pick(1))
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    expect(feature().getByRole('button', { name: /^Pin to/ })).toBeInTheDocument()
  })

  it('opens a feature row’s setup and the feature in the Feature section, lit on the part; again is nothing', async () => {
    await openPage({ stage: 'review' })
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Expand Folder 1' }))
    const faceRow = () => within(resultsTree()!).getByRole('button', { name: 'Face' })
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'false')
    // A browser focuses the button it clicks; jsdom does not.
    faceRow().focus()
    fireEvent.click(faceRow())
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
    expect(viewer().activeDirection).toBe(0)
    await expectWhere('Machined in Folder 1: open it')
    expect(viewer().selection).toEqual(['planned'])
    expect(faceRow()).toHaveAttribute('aria-pressed', 'true')
    // The keys stay on the tree (IN-53).
    expect(document.activeElement).toBe(faceRow())
    // Pressed again: as it was.
    fireEvent.click(faceRow())
    await expectWhere('Machined in Folder 1: open it')
    expect(viewer().selection).toEqual(['planned'])
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
    // The setup's own row puts the feature down, the setup still open.
    fireEvent.click(setupRow('Folder 1'))
    expect(viewer().selection).toBeUndefined()
  })

  it('walks the Results tree’s features with ↓, each selected and shown, the keys kept on the tree', async () => {
    await openPage({
      stage: 'review',
      count: 1,
      plan: planOf([
        {
          ...PLAN.setups[0]!,
          actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'c0ffee'] }],
        },
        PLAN_WITH_SIDE.setups[1]!,
      ]),
    })
    const tree = () => within(resultsTree()!)
    fireEvent.click(tree().getByRole('button', { name: 'Expand Folder 1' }))
    tree().getByRole('button', { name: 'Face' }).focus()
    fireEvent.click(document.activeElement!)
    expect(viewer().selection).toEqual(['planned'])
    const walked: Array<[string | null, unknown]> = []
    for (let step = 0; step < 3; step += 1) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      expect(resultsTree()!.contains(document.activeElement)).toBe(true)
      expect(document.activeElement).toHaveAttribute('aria-pressed', 'true')
      walked.push([
        document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.textContent,
        viewer().selection,
      ])
    }
    expect(walked).toEqual([
      ['Pocket', ['c0ffee']],
      ['Setup 2', undefined],
      ['Open pocket', ['slot']],
    ])
    expect(featureHeading(/Open pocket/)).not.toBeNull()
    // A click on the part selects as before and moves no focus.
    const row = document.activeElement
    await clickPart(pick(1))
    expect(viewer().selection).toEqual(['planned'])
    expect(document.activeElement).toBe(row)
  })

  /** Toolpath cut what was left of the pocket under a tag of its own: face 3, without face 2. */
  const CUT_TRIMMED: EnginePlan = {
    ...PLAN,
    setups: [
      {
        ...PLAN.setups[0]!,
        actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'floorT'] }],
      },
    ],
    trimmedFeatures: [
      {
        featureTag: 'floorT',
        featureType: 'face',
        machiningDirection: up,
        regionIdxs: [3],
        fromFeatureTag: 'c0ffee',
      },
    ],
  }
  /** Select the trimmed feature from its row under Folder 1. */
  const selectTrimmed = () => {
    if (screen.queryByRole('button', { name: 'Expand Folder 1' })) {
      fireEvent.click(screen.getByRole('button', { name: 'Expand Folder 1' }))
    }
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Pocket (custom)' }))
  }

  it('reads a trimmed feature the plan cuts on its own faces: machined, its row selected by them', async () => {
    // Faces 2 (the pocket's, uncut), 4 (the slot's) and 5 (no feature's) are left.
    await openPage({ stage: 'review', plan: CUT_TRIMMED, count: 3 })
    expect(paintOf(3)).toEqual({ region: 3, color: 1, weight: 0.85 })
    expect(red()).toEqual([])
    // Not machined is the DFM view's paint, one at a time: face 3, cut, is not among it.
    act(() => dfmButton()!.onClick())
    expect(red()).toEqual([2, 4, 5])
    selectTrimmed()
    // The viewer reads the report, which lists no trimmed tag: it is lit by its own faces.
    expect(viewer().selection).toBeUndefined()
    expect(viewer().pickedRegions).toEqual([3])
  })

  it('names two trimmed features of one direction that would read the same by their regions (D-83)', async () => {
    const twoPieces: EnginePlan = {
      ...CUT_TRIMMED,
      setups: [
        {
          ...PLAN.setups[0]!,
          actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'floorT', 'wallT'] }],
        },
      ],
      trimmedFeatures: [
        ...CUT_TRIMMED.trimmedFeatures!,
        {
          featureTag: 'wallT',
          featureType: 'wall',
          machiningDirection: up,
          regionIdxs: [2],
          fromFeatureTag: 'c0ffee',
        },
      ],
    }
    await openPage({ stage: 'review', plan: twoPieces, count: 2 })
    if (screen.queryByRole('button', { name: 'Expand Folder 1' })) {
      fireEvent.click(screen.getByRole('button', { name: 'Expand Folder 1' }))
    }
    expect(
      within(resultsTree()!).getByRole('button', { name: 'Pocket (custom) · region 3' }),
    ).toBeInTheDocument()
    expect(
      within(resultsTree()!).getByRole('button', { name: 'Pocket (custom) · region 2' }),
    ).toBeInTheDocument()
    fireEvent.click(
      within(resultsTree()!).getByRole('button', { name: 'Pocket (custom) · region 2' }),
    )
    expect(featureHeading(/^Pocket \(custom\) · region 2/)).toBeInTheDocument()
  })

  it('reads a face as the trimmed feature the plan cuts there, pinned or not, offering no other', async () => {
    // floorT is pinned nowhere: Results reads Toolpath's plan, which cuts it on face 3.
    await openPage({ stage: 'review', plan: CUT_TRIMMED, count: 3 })
    await clickPart(pick(3))
    // Read as the plan has it: the trimmed feature it cuts, no other reading offered in its place.
    expect(featureHeading(/^Pocket \(custom\)/)).toBeInTheDocument()
    expect(
      within(featureSection()).queryByRole('group', { name: 'Features on this face' }),
    ).toBeNull()
  })

  it('outlines the row under the pointer over a trimmed feature selected', async () => {
    await openList({ stage: 'review', plan: CUT_TRIMMED, count: 3 })
    selectTrimmed()
    expect(viewer().pickedRegions).toEqual([3])
    // A listed face under the pointer: its row's faces, over the selection's.
    act(() => viewer().onHoverFeature?.(pick(4)))
    expect(viewer().pickedRegions).toEqual([4])
    act(() => viewer().onHoverFeature?.(null))
    expect(viewer().pickedRegions).toEqual([3])
  })

  it('ends Isolate as a trimmed feature is selected: the viewer cannot draw it alone', async () => {
    await openList({ stage: 'review', plan: CUT_TRIMMED, count: 3 })
    const isolateSlot = () => within(panel()).getByRole('button', { name: 'Isolate Open pocket' })
    fireEvent.click(isolateSlot())
    expect(viewer().isolate).toBe(true)
    selectTrimmed()
    expect(viewer().isolate).toBe(false)
    expect(isolateSlot()).toHaveAttribute('aria-pressed', 'false')
  })

  it('says a trimmed feature’s flag of the corner on its Not machined row, and lights the flag picked', async () => {
    // What is left of the pocket, on a face of its own that the setup took on and did not cut.
    stub.model = {
      ...MODEL,
      regions: [...MODEL.regions, { idx: 7, area: 8, shapeKind: 'Plane' }],
    }
    const missed: EnginePlan = {
      ...planOf([{ ...PLAN.setups[0]!, unmachined: ['a1'] }]),
      trimmedFeatures: [
        {
          featureTag: 'a1',
          featureType: 'pocket',
          machiningDirection: up,
          regionIdxs: [7],
          fromFeatureTag: 'c0ffee',
        },
      ],
    }
    const rule = { ...makeRule('feature', 'any', 'sharpCorner', 'mm', { id: 'c' }), setId: 's' }
    const flagged = {
      ...FLAGGED,
      dfm: {
        ...FLAGGED.dfm!,
        flags: [
          {
            key: 'a1',
            target: 'feature',
            label: 'Pocket (custom)',
            tag: 'a1',
            tags: ['a1'],
            color: 'red',
            unmachined: true,
            hits: [
              { rule, metric: 'unmachined', value: 1, over: 1e9 },
              { rule, metric: 'sharpCorner', value: 1, over: 1 },
            ],
          },
        ],
      },
    } as unknown as EstimateStatePayload
    await openList({ stage: 'review', plan: missed, estimate: flagged, count: 4 })
    // Listed under its reason, as the flag says of the corner.
    expect(row(/^Pocket \(custom\)/).closest('section')).toHaveAttribute(
      'aria-label',
      'Inside corner too tight',
    )
    fireEvent.click(row(/^Pocket \(custom\)/))
    expect(viewer().pickedRegions).toEqual([7])
    // The DFM view paints the flag on the trimmed feature's own face, not on the pocket's.
    act(() => dfmButton()!.onClick())
    const paint = viewer().regionHighlights ?? []
    expect(viewer().highlights ?? []).not.toContainEqual(expect.objectContaining({ tag: 'a1' }))
    expect(
      paint.filter((each) => each.color !== UNMACHINED_FACE_COLOR).map((each) => each.region),
    ).toEqual([7])
    // Selected, its face is over the flag's colour and the red: blue under DFM, as this is (D-78).
    expect(paint.filter((each) => each.region === 7).at(-1)).toEqual({
      region: 7,
      color: 0x2563eb,
      weight: 0.85,
    })
    // The pocket's face 2 is Not machined too, dimmed beside the flag picked.
    expect(paint.filter((each) => each.region === 2)).toEqual([
      { region: 2, color: UNMACHINED_FACE_COLOR, weight: 0.25 },
    ])
  })

  it('greys Isolate on a trimmed feature’s Not machined row, saying why', async () => {
    // What is left of the pocket, on a face of its own that nothing cuts.
    stub.model = {
      ...MODEL,
      regions: [...MODEL.regions, { idx: 7, area: 8, shapeKind: 'Plane' }],
    }
    const trimmed: EnginePlan = {
      ...PLAN,
      trimmedFeatures: [
        {
          featureTag: 'pocketT',
          featureType: 'pocket',
          machiningDirection: up,
          regionIdxs: [7],
          fromFeatureTag: 'c0ffee',
        },
      ],
    }
    await openList({ stage: 'review', plan: trimmed, count: 4 })
    await expectGreyed(
      within(panel()).getByRole('button', { name: 'Isolate Pocket (custom)' }),
      'Isolate can’t show a feature the plan trimmed yet',
    )
  })

  it('waits for the checks before Review Plan reads anything; with no plan of Toolpath’s, weighs a feature by the constraints', async () => {
    stub.plan = null
    stub.server = draftOf(['c0ffee'])
    // The estimate held back: nothing to read the part by, nothing to approve.
    stub.estimate = null
    const held = render(page(false, { ...PART, stage: 'review' }))
    await waitFor(() => expect(stub.viewer).not.toBeNull())
    expect(resultsTree()).toBeNull()
    // Toolpath is done: what is waited on is the plan's reading, not its calculation.
    expect(screen.getAllByRole('status', { name: 'Loading' })).toHaveLength(1)
    expect(viewer().onPickFeature).toBeUndefined()
    expect(action('Approve Plan')).toBeDisabled()
    held.unmount()
    stub.viewer = null
    stub.estimate = ESTIMATE
    const rendered = render(page(false, { ...PART, stage: 'review' }))
    shown = { rerender: rendered.rerender, locked: false, part: PART }
    await waitFor(() => expect(viewer().onPickFeature).toBeDefined())
    await clickPart(pick(2))
    await waitFor(() => expect(featureSection().querySelector('[data-where]')).not.toBeNull())
    await expectWhere('Pinned to Folder 1: open it')
    await clickPart(pick(1))
    await expectWhere('Toolpath Decides: in no setup or frame, not ignored')
  })

  it('keeps Delete to Plan Part: in Review Plan it removes nothing', async () => {
    await openPage()
    openFolder()
    atStage('review')
    fireEvent.keyDown(window, { key: 'Delete' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(stub.handle!.held).toBeNull()
    // Back in Plan Part the folder is no longer open; opened again, Delete asks to remove it.
    atStage('setup')
    openFolder()
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  })

  it('puts down what the tree had selected as the part moves between its stages', async () => {
    await openPage({ draft: draftOf(['planned']), count: 3 })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Face' }))
    // Plan Part paints the feature picked from a row orange (D-37).
    expect(orangeRegions()).toEqual([1, 6])
    atStage('review')
    expect(viewer().selection).toBeUndefined()
    atStage('setup')
    expect(orangeRegions()).toEqual([])
    // Nothing selected: Delete has no feature to take out.
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(messages()).not.toBe('Face removed from Folder 1.')
  })

  it('offers Edit Plan and Approve Plan in Review Plan, none of Plan Part’s four, and ⌘Z steps nothing there', async () => {
    await openPage()
    await pinPocket()
    expect(undoButton()).not.toBeDisabled()
    atStage('review')
    expect(
      within(actionsBar())
        .getAllByRole('button')
        .map((each) => each.textContent),
    ).toEqual(['Edit Plan', 'Approve Plan'])
    fireEvent.keyDown(window, { code: 'KeyZ', metaKey: true })
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')
    atStage('setup')
    expect(pinnedRegions()).toContain(2)
    fireEvent.keyDown(window, { code: 'KeyZ', metaKey: true })
    expect(pinnedRegions()).not.toContain(2)
    expectNothingHeld()
    fireEvent.click(redoButton())
    expect(pinnedRegions()).toContain(2)
  })

  it('moves the part back to Plan Part from Edit Plan, as the lanes would', async () => {
    await openPage({ stage: 'review' })
    expect(action('Edit Plan')).not.toBeDisabled()
    fireEvent.click(action('Edit Plan'))
    await waitFor(() => expect(stub.move).toHaveBeenCalledWith('a1', 'setup'))
    await waitFor(() => expect(stub.onChanged).toHaveBeenCalled())
  })

  it('moves the part on to Estimate from Approve Plan, through the checklist; held edits stop it', async () => {
    await openPage({ stage: 'review' })
    fireEvent.click(action('Approve Plan'))
    const checklist = await screen.findByRole('alertdialog')
    expect(within(checklist).getByText('Ready to move on?')).toBeInTheDocument()
    fireEvent.click(within(checklist).getByRole('button', { name: /^Move on/ }))
    await waitFor(() => expect(stub.move).toHaveBeenCalledWith('a1', 'estimate'))
    await waitFor(() => expect(stub.onChanged).toHaveBeenCalled())
    // Edits held unapplied: the move is refused, with why, on the status line.
    stub.move.mockClear()
    await pinPocket()
    atStage('review')
    fireEvent.click(action('Approve Plan'))
    await waitFor(() => expect(messages()).toBe('Apply or discard your plan changes first.'))
    expect(stub.move).not.toHaveBeenCalled()
  })

  it('greys the moves on a closed revision, and Approve Plan while the model is unread', async () => {
    const { unmount } = await openPage({ stage: 'review', locked: true })
    await expectGreyed(action('Edit Plan'), 'Read-only revision')
    await expectGreyed(action('Approve Plan'), 'Read-only revision')
    unmount()
    // Toolpath reading the model: nothing to price yet, but the plan can be gone back to.
    await openPage({
      stage: 'review',
      part: { ...PART, state: { kind: 'analyzing' } },
    })
    expect(action('Edit Plan')).not.toBeDisabled()
    await expectGreyed(action('Approve Plan'), 'The model is still being read.')
  })

  it('says a plan stated on an older analysis in the page’s words, and an unmeasured feature too', async () => {
    const failed = (error: string) =>
      ({ ...PART, state: { kind: 'plan_failed', error }, plan: 'failed' }) as PartSummary
    const { unmount } = await openPage({
      stage: 'review',
      part: failed('stale_regions: 4 marked on kernel 0.9'),
    })
    expect(
      within(screen.getByRole('alert')).getByText(
        'Toolpath was updated since this part was analyzed. Try again to analyze it again.',
      ),
    ).toBeInTheDocument()
    unmount()
    await openPage({
      stage: 'review',
      part: failed(
        'refused_user_plan: 1 refused: setup 0: feature FeatureTag(0) is not among the features offered',
      ),
    })
    expect(
      within(screen.getByRole('alert')).getByText(
        'Folder 1: feature FeatureTag(0) could not be measured, so Toolpath cannot plan it — unpin it, or pin its faces as another feature',
      ),
    ).toBeInTheDocument()
  })

  it('offers neither Try again nor Request plan while the page is locked or Toolpath works, and takes one ask at a time', async () => {
    const failed = {
      ...PART,
      state: { kind: 'plan_failed', error: 'refused_user_plan: 1 refused: setup 0: x' },
      plan: 'failed',
    } as PartSummary
    const { unmount } = await openPage({ stage: 'review', part: failed, locked: true })
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    unmount()
    // Planned, its times on the way, and the constraints applied since: the run under way asks
    // for their plan as it lands, so there is nothing to ask for meanwhile.
    const waiting = { ...CHANGED, planned: true, state: { kind: 'planning' } } as PartSummary
    const page2 = await openPage({
      stage: 'review',
      part: waiting,
      draft: { ...draftOf(), changed: true },
    })
    // The loader says Toolpath is planning; nothing more is said of it.
    expect(await screen.findAllByRole('status', { name: 'Planning…' })).toHaveLength(1)
    expect(screen.queryByText(/Planned once/)).toBeNull()
    expect(screen.queryByText('Not planned for these constraints yet.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Request plan' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    page2.unmount()
    // One ask out: a second click while it is is nothing.
    stub.retry.mockClear()
    stub.retry.mockImplementationOnce(() => new Promise(() => undefined))
    await openPage({ stage: 'review', part: failed })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(stub.retry).toHaveBeenCalledTimes(1)
  })

  it('says over the Constraints tree why Toolpath refused, with Try again', async () => {
    const failed = {
      ...PART,
      state: {
        kind: 'plan_failed',
        error: 'refused_user_plan: 1 refused: setup 0: FeatureTag(0) is excluded',
      },
      plan: 'failed',
    } as PartSummary
    const { unmount } = await openPage({ part: failed })
    const notice = screen.getByRole('alert')
    expect(within(notice).getByText('Folder 1: FeatureTag(0) is excluded')).toBeInTheDocument()
    // One banner, where the constraints it refused are put right.
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    // Review is offered all the same: Review Plan says where the plan stands.
    expect(reviewButton()).not.toBeDisabled()
    fireEvent.click(within(notice).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(stub.retry).toHaveBeenCalledWith('p1'))
    unmount()
    // Locked, the refusal is said and nothing is offered.
    await openPage({ part: failed, locked: true })
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('says in Plan Part why Try again was refused, though it says nothing of what was done (D-45)', async () => {
    const failed = {
      ...PART,
      state: {
        kind: 'plan_failed',
        error: 'refused_user_plan: 1 refused: setup 0: FeatureTag(0) is excluded',
      },
      plan: 'failed',
    } as PartSummary
    stub.retry.mockRejectedValueOnce(new Error('Toolpath is busy: try again in a minute.'))
    await openPage({ part: failed })
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }))
    // Said a moment by the pointer; the refusal stays in the page's messages, nothing over the part.
    expect(await screen.findByText('Toolpath is busy: try again in a minute.')).toBeInTheDocument()
    expect(
      within(document.getElementById('plan-messages')!).queryByText(
        'Toolpath is busy: try again in a minute.',
      ),
    ).toBeNull()
  })

  it('stays in Plan Part as a plan lands, with no banner; Review in the bar moves the part on', async () => {
    const planning = { ...CHANGED, state: { kind: 'planning' }, plan: 'pending' } as PartSummary
    await openPage({ part: CHANGED, draft: { ...draftOf(), changed: true } })
    // Never asked for, or Toolpath at work: Review is offered whatever the plan's state.
    expect(reviewButton()).not.toBeDisabled()
    showPart(planning)
    expect(reviewButton()).not.toBeDisabled()
    // Landed: the part stays, with no banner saying so; Review is the way on — the same move
    // the lanes make, so the lanes and the page agree.
    stub.server = draftOf()
    showPart(PART)
    await waitFor(() => expect(undoButton()).toBeDisabled())
    expect(screen.queryByText('Toolpath has planned this part.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Review plan' })).toBeNull()
    expect(resultsTree()).toBeNull()
    fireEvent.click(reviewButton()!)
    await waitFor(() => expect(stub.move).toHaveBeenCalledWith('a1', 'review'))
    await waitFor(() => expect(stub.onChanged).toHaveBeenCalled())
    // As the stage comes back: Review Plan, the results, nothing waiting.
    atStage('review')
    expect(resultsTree()).not.toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(reviewButton()).toBeNull()
    expect(action('Approve Plan')).toBeInTheDocument()
  })

  it('reads Apply in Review’s place once an edit is held, and Review again after Discard', async () => {
    await openPage()
    expectNothingHeld()
    openFolder()
    await adoptAt(2)
    // Held edits are the person's to apply: no Review over them.
    expect(reviewButton()).toBeNull()
    expect(applyButton()).not.toBeDisabled()
    showPart({ ...PART, state: { kind: 'planning' }, plan: 'pending' })
    showPart(PART)
    await waitFor(() => expect(applyButton()).not.toBeDisabled())
    expect(reviewButton()).toBeNull()
    expect(resultsTree()).toBeNull()
    // Discarded, nothing is held: Review is back.
    fireEvent.click(discardButton())
    expectNothingHeld()
    expect(reviewButton()).not.toBeDisabled()
    // Undo holds the edit again; Redo lets it go.
    fireEvent.click(undoButton())
    expect(reviewButton()).toBeNull()
    expect(applyButton()).not.toBeDisabled()
  })

  it('greys Review on a closed revision, saying so: its part moves nowhere', async () => {
    await openPage({ locked: true })
    expect(screen.queryByText('Toolpath has planned this part.')).toBeNull()
    await expectGreyed(reviewButton()!, 'Read-only revision')
  })

  it('shows Review Plan at once as an Apply goes through, loaders in place of the last results until the run’s are read', async () => {
    await openPage()
    await pinPocket()
    // The reads after the Apply held back: what is shown meanwhile.
    stub.estimate = null
    await clickApply()
    expect(stub.onChanged).toHaveBeenCalledTimes(1)
    // The save answered with Review Plan: shown as it, ahead of the quote being read again — so
    // the stale summary offers no Review of a part already there — but none of the last run's.
    expect(reviewButton()).toBeNull()
    expect(resultsTree()).toBeNull()
    expect(viewer().onPickFeature).toBeUndefined()
    await expectGreyed(action('Approve Plan'), 'The plan and its checks are still being read')
    expect(action('Edit Plan')).not.toBeDisabled()
    // The summary catches up: Review Plan, the run pending.
    showPart({ ...PART, state: { kind: 'updating' }, plan: 'pending' })
    atStage('review')
    expect(screen.queryByText('Toolpath is planning…')).toBeNull()
    expect(resultsTree()).toBeNull()
    // Landed, and read: the results.
    stub.estimate = ESTIMATE
    showPart({ ...PART, resultsVersion: 'job-2' })
    await waitFor(() => expect(resultsTree()).not.toBeNull())
    // Back in Plan Part later, the page follows the part again.
    atStage('setup')
    expect(resultsTree()).toBeNull()
    expect(reviewButton()).toBeInTheDocument()
  })

  it('applies what is held, by the same Apply, as the lanes move the part on to Review Plan', async () => {
    await openPage()
    expect(stub.handle!.apply).toBeNull()
    await pinPocket()
    const was = stub.server!.version
    await act(async () => {
      expect(await movePart(PART, 'review', { planPage: stub.handle })).toBeNull()
    })
    // One save, which moved the part on: no stage write of its own, and Review Plan shown at once,
    // its results as soon as they are read again for the run applied.
    expect(stub.server!.version).toBe(was + 1)
    expect(stub.move).not.toHaveBeenCalled()
    expect(stub.onChanged).toHaveBeenCalledTimes(1)
    // Applied, nothing says so: the page goes on to Review Plan.
    expect(screen.queryByText('Changes applied.')).toBeNull()
    expect(resultsTree()).toBeNull()
    // The summary catches up with the save: the run applied, read.
    atStage('review')
    await waitFor(() => expect(resultsTree()).not.toBeNull())
  })

  it('pins nothing from a click in Review Plan, whatever folder was open before the move', async () => {
    await openPage()
    openFolder()
    atStage('review')
    await clickPart(pick(2))
    expect(stub.handle!.held).toBeNull()
    expect(screen.queryByText(/pinned to/i)).toBeNull()
    // The click only selected.
    expect(featureHeading(/^Pocket/)).toBeInTheDocument()
    expect(viewer().selection).toEqual(['c0ffee'])
    // Back in Plan Part, no folder is open: the part's details, as the page opens (D-28).
    atStage('setup')
    expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
    expect(partDetails()).toBeInTheDocument()
    expectNothingHeld()
  })

  it('says why the move was refused, in the page’s messages, Review pointing at it, and stays', async () => {
    stub.move.mockRejectedValueOnce(new Error('This revision can no longer be changed.'))
    await openPage()
    fireEvent.click(reviewButton()!)
    await waitFor(() => expect(messages()).toBe('This revision can no longer be changed.'))
    expect(messageAlerts().map((alert) => alert.textContent)).toEqual([
      'This revision can no longer be changed.',
    ])
    expect(reviewButton()!.getAttribute('aria-describedby')).toContain('plan-messages')
    expect(stub.onChanged).not.toHaveBeenCalled()
    expect(resultsTree()).toBeNull()
    // The next edit puts it behind.
    await pinPocket()
    expect(messages()).toBe('')
    expect(action(/^Apply/).getAttribute('aria-describedby') ?? '').not.toContain('plan-messages')
  })

  it('keeps the rows picked in Constraints as a pending run fails', async () => {
    const cutsPocket = planOf([
      {
        idx: 0,
        direction: up,
        statedSetup: 0,
        unmachined: [],
        actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'c0ffee'] }],
      },
    ])
    await openPage({ plan: cutsPocket, draft: draftOf(['c0ffee', 'floor']), count: 2 })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Face' }), { ctrlKey: true })
    expect(viewer().selection).toEqual(['floor'])
    showPart({ ...PART, state: { kind: 'planning' }, plan: 'pending' })
    showPart({
      ...PART,
      state: { kind: 'plan_failed', error: 'refused_user_plan: 1 refused: setup 0: x' },
      plan: 'failed',
    })
    expect(viewer().selection).toEqual(['floor'])
  })

  it('names, selects and lights the features a tool outside the libraries cuts, from its row', async () => {
    const outside = {
      ...ESTIMATE,
      dfm: {
        rulesKey: 'r',
        checkedAt: '2026-01-01',
        geometry: true,
        checked: { rules: 1, sets: 1 },
        flags: [
          {
            key: 'tool:T1',
            target: 'tool',
            label: 'T1',
            // As an older check spelled them: the plan's case, not the report's.
            tags: ['C0FFEE', 'slot'],
            color: 'red',
            hits: [
              {
                rule: { ...OUTSIDE_CRIB_RULE, setId: 's' },
                metric: 'outsideCrib',
                value: 1,
                over: 1e8,
                reasons: ['ClearanceAtSharpCorner'],
              },
            ],
          },
        ],
        stale: false,
      },
    } as unknown as EstimateStatePayload
    await openPage({ stage: 'review', estimate: outside })
    openDfmRule()
    const row = openedPartDetails().getByRole('button', { name: 'Tool T1 · Pocket, Open pocket' })
    fireEvent.click(row)
    await waitFor(() => expect(viewer().selection).toEqual(['c0ffee', 'slot']))
    // Every feature the flag lights is orange, not the first alone (D-69); the view is as it was (D-77).
    expect(viewShown()).toBe('Directions')
    expect(orangeRegions()).toEqual([2, 3, 4])
    expect(row).toHaveAttribute('aria-pressed', 'true')
    expect(featureHeading(/^Pocket/)).toBeInTheDocument()
    // Pressed again, it is put down.
    fireEvent.click(row)
    await waitFor(() => expect(viewer().selection).toBeUndefined())
  })

  it('opens Toolpath’s setup from a DFM flag picked, the list staying; put down, the setup stays', async () => {
    await openPage({ stage: 'review', estimate: FLAGGED })
    openDfmRule()
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(flagRow()!)
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
    expect(viewer().selection).toEqual(['planned'])
    // Its feature selected, the view is as it was (D-77), the selection orange (D-69).
    expect(viewShown()).toBe('Directions')
    expect(orangeRegions()).toEqual([1, 6])
    // The DFM list stays, its flag picked: the next can be picked from it.
    expect(within(partDetails()!).getByRole('button', { name: /^Bracket/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(flagRow()).toHaveAttribute('aria-pressed', 'true')
    // Pressed again, the feature is put down and the setup stays open.
    fireEvent.click(flagRow()!)
    expect(viewer().selection).toBeUndefined()
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
    expect(within(partDetails()!).getByRole('button', { name: /^Bracket/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps a setup open that cuts a flagged feature, else opens the first; a tree row opens its own setup', async () => {
    const twice = planOf([
      ...PLAN.setups,
      {
        idx: 1,
        direction: side,
        unmachined: [],
        actions: [{ idx: 0, toolName: 'T2', featureTags: ['planned'] }],
      },
    ])
    await openPage({ stage: 'review', plan: twice, estimate: FLAGGED })
    openDfmRule()
    for (const name of ['Expand Folder 1', 'Expand Setup 2']) {
      const expand = screen.queryByRole('button', { name })
      if (expand) {
        fireEvent.click(expand)
      }
    }
    /** The planned face's row under Setup 2: the tree's last. */
    const rowUnderSetup2 = () =>
      within(resultsTree()!).getAllByRole('button', { name: 'Face' }).at(-1)!
    // The DFM card with nothing open: the first setup that cuts it opens.
    fireEvent.click(flagRow()!)
    expect(viewer().selection).toEqual(['planned'])
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
    // Its row under Setup 2, with Folder 1 open: Setup 2 opens.
    fireEvent.click(rowUnderSetup2())
    expect(viewer().selection).toEqual(['planned'])
    expect(setupRow('Setup 2')).toHaveAttribute('aria-pressed', 'true')
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'false')
    // The DFM card with Setup 2 open, which cuts it too: Setup 2 stays.
    fireEvent.click(flagRow()!)
    fireEvent.click(flagRow()!)
    expect(viewer().selection).toEqual(['planned'])
    expect(setupRow('Setup 2')).toHaveAttribute('aria-pressed', 'true')
    // Its row under Setup 2 with nothing open: Setup 2 opens.
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(setupRow('Setup 2')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(rowUnderSetup2())
    expect(setupRow('Setup 2')).toHaveAttribute('aria-pressed', 'true')
  })

  it('picks the same feature, in the same setup, from its DFM card, its tree row and its list row', async () => {
    // Toolpath meant to cut the pocket in its setup, and did not: a row of the setup's, and of
    // the Not machined list, cut in no setup.
    const missed = planOf([{ ...PLAN.setups[0]!, unmachined: ['c0ffee'] }])
    const flaggedPocket = {
      ...FLAGGED,
      dfm: {
        ...FLAGGED.dfm!,
        flags: [
          {
            ...FLAGGED.dfm!.flags[0]!,
            key: 'c0ffee',
            label: 'Pocket',
            tag: 'c0ffee',
            tags: ['c0ffee'],
          },
        ],
      },
    } as EstimateStatePayload
    await openPage({ stage: 'review', plan: missed, estimate: flaggedPocket })
    const picked = () => ({
      selection: viewer().selection,
      folder1: setupRow('Folder 1').getAttribute('aria-pressed'),
      details: featureHeading(/^Pocket/) !== null,
    })
    fireEvent.click(setupRow('Folder 1'))
    openDfmRule()
    // The DFM card's: the list stays, the flag picked.
    fireEvent.click(openedPartDetails().getByRole('button', { name: 'Pocket' }))
    const fromCard = picked()
    expect(fromCard.selection).toEqual(['c0ffee'])
    expect(fromCard.folder1).toBe('true')
    expect(fromCard.details).toBe(true)
    expect(openedPartDetails().getByRole('button', { name: 'Pocket' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    // The tree row's, under the setup open.
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: /^Pocket/ }))
    expect(picked()).toEqual(fromCard)
    fireEvent.keyDown(window, { key: 'Escape' })
    // The Not machined list's, its setup opened again over it: the list stays as the row is picked.
    fireEvent.click(listButton())
    fireEvent.click(setupRow('Folder 1'))
    fireEvent.click(row(/^Pocket/))
    expect(picked()).toEqual(fromCard)
    expect(panel()).toBeInTheDocument()
    expect(openRow()).toHaveTextContent(/^Pocket/)
    // With nothing open, the DFM card leaves it so — the pocket is cut in no setup — while its
    // row opens the setup it is a row of.
    fireEvent.click(screen.getByRole('button', { name: 'Close Not machined · 3' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'false')
    // The list going folds the rules again, as it does the sections.
    openDfmRule()
    fireEvent.click(openedPartDetails().getByRole('button', { name: 'Pocket' }))
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Expand Folder 1' }))
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: /^Pocket/ }))
    expect(viewer().selection).toEqual(['c0ffee'])
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
  })

  it('picks a DFM flag from a click on its chip, as on its name', async () => {
    await openPage({ stage: 'review', estimate: FLAGGED })
    openDfmRule()
    const card = flagRow()!.closest('li')!
    fireEvent.click(within(card).getByText('L/D to top of part 10'))
    expect(viewer().selection).toEqual(['planned'])
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps the open setup, or none, for a feature clicked on the part: a click only selects', async () => {
    await openPage({ stage: 'review', plan: PLAN_WITH_SIDE, count: 2 })
    await clickPart(pick(1))
    expect(viewer().selection).toEqual(['planned'])
    expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(setupRow('Setup 2'))
    expect(viewer().viewDirection).toEqual(side)
    // The planned face is cut in Folder 1, not the setup open: it stays open, the part as it was.
    await clickPart(pick(1))
    expect(viewer().selection).toEqual(['planned'])
    expect(setupRow('Setup 2')).toHaveAttribute('aria-pressed', 'true')
    expect(viewer().viewDirection).toEqual(side)
    // A right click is nothing.
    await clickPart(rightPick(4))
    expect(viewer().selection).toEqual(['planned'])
  })

  it('opens the setup a checklist line is about, from Review Plan, where the checklist runs', async () => {
    await openPage({ plan: ROUGHED, count: 2, stage: 'review' })
    let answer: Promise<boolean> = Promise.resolve(true)
    act(() => {
      answer = stub.handle!.beforeConfirm()
    })
    const checklist = await screen.findByRole('alertdialog')
    const line = within(checklist)
      .getByText('1 feature not finished: Toolpath roughs it, but no pass finishes it.')
      .closest('li')!
    fireEvent.click(within(line).getByRole('button', { name: 'Show' }))
    expect(await act(() => answer)).toBe(false)
    expect(resultsTree()).not.toBeNull()
    await waitFor(() => expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true'))
    // The feature it counts, selected, lit on the part and pressed in the tree.
    await waitFor(() => expect(viewer().selection).toEqual(['c0ffee']))
    expect(
      within(resultsTree()!)
        .getAllByRole('button', { pressed: true })
        .some((row) => /Pocket/.test(row.textContent)),
    ).toBe(true)
  })

  it('lists what is roughed but not finished apart: never counted as not machined, opened by its own row', async () => {
    // The pocket, pinned to Folder 1, and its floor share face 1; both are roughed, never finished.
    const roughed = planOf([
      {
        idx: 0,
        direction: up,
        statedSetup: 0,
        unmachined: ['c0ffee', 'floor'],
        actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'c0ffee', 'floor'] }],
      },
    ])
    await openList({ plan: roughed, count: 2, draft: draftOf(['c0ffee']) })
    const uncut = Number(listButton().getAttribute('aria-label')!.split(', ')[1])
    // Counted apart, in the panel's heading; the tree counts what nothing machines alone.
    expect(
      screen.getByRole('heading', { name: `Not machined · ${uncut} · Not finished · 2` }),
    ).toBeInTheDocument()
    const roughedGroup = within(panel()).getByRole('region', { name: 'Roughed, not finished' })
    expect(within(roughedGroup).getByRole('heading')).toHaveTextContent(/2$/)
    // Features share faces: the floor's line opens the floor's row, not the pocket's before it.
    const [, floor] = [...roughedGroup.querySelectorAll<HTMLElement>('[data-row-opener]')]
    fireEvent.click(floor!)
    expect(openRow()).toBe(floor)
    // On the part it says why, and still where it is roughed.
    expect(viewer().hoverNote?.('c0ffee')).toEqual({
      title: 'Not finished',
      lines: ['Roughed, not finished', expect.stringMatching(/Folder 1/)],
    })
  })

  it('offers Feature hover once Toolpath’s plan is read, naming a feature it cuts', async () => {
    const floorCut = planOf([
      {
        idx: 0,
        direction: up,
        statedSetup: 0,
        unmachined: [],
        actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'floor'] }],
      },
    ])
    await openPage({ plan: floorCut })
    // Plan Part: no card, which could only say each direction's reading; the face is still lit.
    expect(viewer().featureHover).toBe(false)
    expect(viewer().hoverFeature).toBeUndefined()
    expect(viewer().onHoverFeature).toBeDefined()
    atStage('review')
    await waitFor(() => expect(viewer().featureHover).toBe(true))
    // The pocket and its floor share face 3: the card names the floor, which the plan cuts.
    expect(viewer().hoverFeature?.(['c0ffee', 'floor'])).toBe('floor')
    expect(viewer().hoverFeature?.(['slot'])).toBeNull()
  })

  it('lights every feature a checklist line counts, in place of what was selected before', async () => {
    const both = planOf([
      {
        idx: 0,
        direction: up,
        statedSetup: 0,
        unmachined: ['c0ffee', 'floor'],
        actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'c0ffee', 'floor'] }],
      },
    ])
    await openPage({ plan: both, count: 2, stage: 'review' })
    // Something else selected first.
    fireEvent.click(setupRow('Folder 1'))
    await clickPart(pick(1))
    await waitFor(() => expect(viewer().selection).toEqual(['planned']))
    let answer: Promise<boolean> = Promise.resolve(true)
    act(() => {
      answer = stub.handle!.beforeConfirm()
    })
    const checklist = await screen.findByRole('alertdialog')
    const line = within(checklist)
      .getByText(/^2 features not finished/)
      .closest('li')!
    fireEvent.click(within(line).getByRole('button', { name: 'Show' }))
    expect(await act(() => answer)).toBe(false)
    await waitFor(() => expect(viewer().selection).toEqual(['c0ffee', 'floor']))
    const pressed = within(resultsTree()!)
      .getAllByRole('button', { pressed: true })
      .map((row) => row.textContent)
    expect(pressed.some((text) => /Pocket/.test(text))).toBe(true)
    expect(pressed.some((text) => /Face/.test(text))).toBe(true)
    // Another click on the part ends it: what it selects alone is lit.
    await clickPart(pick(1))
    await waitFor(() => expect(viewer().selection).toEqual(['planned']))
    // Ended for good: the line's first feature selected again later is lit alone.
    await clickPart(pick(2))
    await waitFor(() => expect(viewer().selection).toEqual(['c0ffee']))
  })

  describe('the Not machined list', () => {
    it('counts features and lists them under why, each reason said once', async () => {
      await openPage()
      // Not machined is a result, not a constraint: nothing is painted red.
      expect(red()).toEqual([])
      showList()
      expect(screen.getByRole('heading', { name: 'Not machined · 3' })).toBeInTheDocument()
      expect(rows().map((each) => each.textContent)).toEqual(['Pocket', 'Open pocket', 'Face 5'])
      const group = (name: string) => within(panel()).getByRole('region', { name })
      const lines = (name: string) =>
        within(group(name))
          .getAllByRole('button', { pressed: false })
          .filter((each) => each.hasAttribute('data-row-opener'))
      expect(lines('Left out of the plan')).toHaveLength(2)
      expect(lines('Not part of any feature')).toHaveLength(1)
      expect(within(group('Left out of the plan')).getByRole('heading')).toHaveTextContent(
        /Left out of the plan2$/,
      )
      expect(within(group('Not part of any feature')).getByRole('heading')).toHaveTextContent(
        /Not part of any feature1$/,
      )
      // The list explains itself: nothing is said of how it is used.
      expect(screen.queryByText(/^Click a face to find it in the list/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Close Not machined · 3' }))
      expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
      expect(document.activeElement).toBe(listButton())
    })

    it('reads what Toolpath’s plan machines, whatever the folders face; the bar reads the view', async () => {
      // Toolpath's plan cuts the slot from +X though no folder faces +X: it is machined all the same.
      await openList({ plan: PLAN_WITH_SIDE, count: 2, draft: { ...draftOf(), changed: true } })
      expect(rows().map((each) => each.textContent)).toEqual(['Pocket', 'Face 5'])
      // The list is the Results view's, whose bar meters what the plan machines.
      expect(screen.getByText('2 machined')).toBeInTheDocument()
      expect(screen.getByText('2 not machined')).toBeInTheDocument()
      expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '56')
      // In Plan Part, nothing is pinned or ignored: every face is open, left to Toolpath.
      atStage('setup')
      expect(screen.getByText('4 left to Toolpath')).toBeInTheDocument()
      expect(screen.queryByText(/not machined$/)).toBeNull()
      expect(screen.queryByRole('meter')).toBeNull()
      act(() => {
        void stub.handle!.beforeConfirm()
      })
      const checklist = await screen.findByRole('alertdialog')
      expect(within(checklist).getByText('2 features nothing machines.')).toBeInTheDocument()
      fireEvent.click(within(checklist).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    })

    it('is a worklist to read: no Pin, no Ignore; what is pinned stays listed until Toolpath plans again', async () => {
      await openList()
      expect(within(panel()).queryByRole('button', { name: /^(Pin|Pinned|Ignore)$/ })).toBeNull()
      expect(stub.handle!.held).toBeNull()
      // Pinned in Plan Part, the pocket is still what Toolpath's last plan leaves.
      await pinPocket()
      expect(pinnedRegions()).toContain(2)
      showList()
      expect(screen.getByRole('heading', { name: 'Not machined · 3' })).toBeInTheDocument()
      expect(row(/^Pocket/)).toBeInTheDocument()
      // The list leaves the view as it was (D-77): under Directions, Review Plan paints what
      // Toolpath's plan did: faces 1 and 6, in full; the pin is Plan Part's. The list stays open.
      expect(viewShown()).toBe('Directions')
      expect(pinnedRegions()).toEqual([1, 6])
      expect(panel()).toBeInTheDocument()
    })

    it('opens the row of a listed face clicked on the part, and outlines the row under the pointer', async () => {
      await openList()
      act(() => viewer().onHoverFeature?.(pick(3)))
      expect(viewer().pickedRegions).toEqual([2, 3])
      await clickPart(pick(4))
      expect(openRow()).toHaveTextContent(/^Open pocket/)
      // A listed face two features share: the row says which is meant, so its details show, the
      // other reading a chip over them — not the bare picker.
      await clickPart(pick(3))
      expect(openRow()).toHaveTextContent(/^Pocket/)
      expect(featureHeading(/^Pocket/)).toBeInTheDocument()
      expect(viewer().selection).toEqual(['c0ffee'])
      expect(
        within(featureSection()).getByRole('group', { name: 'Features on this face' }),
      ).toHaveClass('flex-row')
      // A right click does nothing: the row stays open.
      await clickPart({ ...pick(1), modifiers: { secondary: true } } as PartPick)
      expect(openRow()).toHaveTextContent(/^Pocket/)
      // A face the list does not name closes the open row: it is no longer what is selected.
      await clickPart(pick(1))
      expect(openRow()).toBeNull()
      expect(viewer().selection).toEqual(['planned'])
    })

    it('opens a row by selecting its feature, orange over its red, with only its arrow; the Feature section offers the others on its faces', async () => {
      await openList({ paintDefaults: true })
      // The red faces alone: chosen, as the list leaves the view as it was (D-77).
      chooseView('Not Machined')
      expect(openRow()).toBeNull()
      fireEvent.click(row(/^Pocket/))
      // The row's feature is the one selected, which is what opens the row: orange over its red
      // (D-69), its details below the list.
      expect(openRow()).toHaveTextContent(/^Pocket/)
      expect(viewer().selection).toEqual(['c0ffee'])
      expect(orangeRegions()).toEqual([2, 3])
      expect(red()).toEqual([4, 5])
      expect(viewer().arrows).toEqual([0])
      expect(featureHeading(/^Pocket/)).toBeInTheDocument()
      // The list names no other feature: the floor, on one of the row's faces, is a chip over
      // the details, the one place alternates show.
      expect(within(panel()).queryByText('Also read as:')).toBeNull()
      expect(within(panel()).queryByRole('button', { name: /^Face$/ })).toBeNull()
      const readings = () =>
        within(within(featureSection()).getByRole('group', { name: 'Features on this face' }))
      expect(readings().getByRole('button', { name: /^Pocket/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      fireEvent.click(readings().getByRole('button', { name: /^Face/ }))
      expect(viewer().selection).toEqual(['floor'])
      expect(featureHeading(/^Face/)).toBeInTheDocument()
      // Read as another feature, the faces are the row's still: it stays open.
      expect(openRow()).toHaveTextContent(/^Pocket/)
      expect(stub.handle!.held).toBeNull()
      // Another row pressed is selected in its place; the open row pressed is put down.
      fireEvent.click(row(/^Open pocket/))
      expect(openRow()).toHaveTextContent(/^Open pocket/)
      expect(viewer().selection).toEqual(['slot'])
      fireEvent.click(row(/^Open pocket/))
      expect(openRow()).toBeNull()
      expect(viewer().selection).toBeUndefined()
      // A face no feature includes: its row opens on the face itself, outlined.
      fireEvent.click(row(/^Face 5/))
      expect(openRow()).toHaveTextContent(/^Face 5/)
      expect(viewer().pickedRegions).toEqual([5])
    })

    it('opens the row pressed for the feature selected already, read at a face another row lists', async () => {
      // A rib shares face 3 with the pocket, whose row lists it, and has face 7, its own row's.
      stub.model = {
        ...MODEL,
        regions: [...MODEL.regions, { idx: 7, area: 15, shapeKind: 'Plane' }],
        features: [
          ...MODEL.features,
          { tag: 'rib', featureType: 'wall', regionIdxs: [3, 7], machiningDirection: up },
        ],
      }
      await openList({ count: 4 })
      await clickPart(pick(3))
      expect(openRow()).toHaveTextContent(/^Pocket/)
      // Read as the rib at face 3: the pocket's row stays open.
      fireEvent.click(
        within(
          within(featureSection()).getByRole('group', { name: 'Features on this face' }),
        ).getByRole('button', { name: /^Wall/ }),
      )
      expect(viewer().selection).toEqual(['rib'])
      expect(openRow()).toHaveTextContent(/^Pocket/)
      // The rib's own row pressed opens it, the rib still selected.
      fireEvent.click(row(/^Wall/))
      expect(openRow()).toHaveTextContent(/^Wall/)
      expect(viewer().selection).toEqual(['rib'])
    })

    it('stays open as a feature row of the Results tree opens its setup, or the setup’s own row', async () => {
      await openList()
      fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Expand Folder 1' }))
      fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Face' }))
      expect(panel()).toBeInTheDocument()
      expect(viewer().selection).toEqual(['planned'])
      expect(setupRow('Folder 1')).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(setupRow('Folder 1'))
      fireEvent.click(setupRow('Folder 1'))
      expect(panel()).toBeInTheDocument()
    })

    it('isolates a row’s feature, the row opening for it, through another reading, until it is put down', async () => {
      await openList()
      // From a row not open: it opens, its feature selected and drawn alone.
      fireEvent.click(within(panel()).getByRole('button', { name: 'Isolate Pocket' }))
      expect(openRow()).toHaveTextContent(/^Pocket/)
      expect(viewer().isolate).toBe(true)
      expect(viewer().selection).toEqual(['c0ffee'])
      // Read as the floor, from the Feature section: that is what is drawn alone.
      fireEvent.click(
        within(
          within(featureSection()).getByRole('group', { name: 'Features on this face' }),
        ).getByRole('button', { name: /^Face/ }),
      )
      expect(viewer().selection).toEqual(['floor'])
      expect(viewer().isolate).toBe(true)
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(openRow()).toBeNull()
      expect(viewer().isolate).toBe(false)
      // Pressed again on an isolated row, it stops, the row still open.
      fireEvent.click(within(panel()).getByRole('button', { name: 'Isolate Pocket' }))
      expect(viewer().isolate).toBe(true)
      fireEvent.click(within(panel()).getByRole('button', { name: 'Isolate Pocket' }))
      expect(viewer().isolate).toBe(false)
      expect(openRow()).toHaveTextContent(/^Pocket/)
      expect(viewer().selection).toEqual(['c0ffee'])
    })

    it('puts the selected feature down on Escape, its row closing, then closes the list, giving focus back to its button', async () => {
      await openList()
      fireEvent.click(row(/^Pocket/))
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(featurePrompt()).toBeInTheDocument()
      expect(panel()).toBeInTheDocument()
      expect(openRow()).toBeNull()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
      expect(document.activeElement).toBe(listButton())
    })

    it('opens on the first row from the Confirm checklist', async () => {
      await openPage({ stage: 'review' })
      let answer: Promise<boolean> = Promise.resolve(true)
      act(() => {
        answer = stub.handle!.beforeConfirm()
      })
      const checklist = await screen.findByRole('alertdialog')
      fireEvent.click(within(checklist).getAllByRole('button', { name: 'Show' })[0]!)
      expect(await act(() => answer)).toBe(false)
      await waitFor(() => expect(openRow()).toHaveTextContent(/^Pocket/))
    })

    it('unfolds its part, folded by hand, as the checklist opens it, and gives focus back as it closes', async () => {
      await openPage({ stage: 'review' })
      fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Collapse Bracket' }))
      expect(document.querySelector('[data-part-group]')).toBeNull()
      let answer: Promise<boolean> = Promise.resolve(true)
      act(() => {
        answer = stub.handle!.beforeConfirm()
      })
      const checklist = await screen.findByRole('alertdialog')
      fireEvent.click(within(checklist).getAllByRole('button', { name: 'Show' })[0]!)
      expect(await act(() => answer)).toBe(false)
      await waitFor(() => expect(openRow()).toHaveTextContent(/^Pocket/))
      // The part unfolds in an effect after the list opens: waited for, as the row is.
      expect(
        await within(resultsTree()!).findByRole('button', { name: 'Collapse Bracket' }),
      ).toBeInTheDocument()
      expect(listButton()).toHaveAttribute('aria-pressed', 'true')
      fireEvent.keyDown(window, { key: 'Escape' })
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
      expect(document.activeElement).toBe(listButton())
    })

    it('opens the same row from the Confirm checklist whatever setup is open, which stays; Escape backs out one at a time', async () => {
      const showFirst = async () => {
        let answer: Promise<boolean> = Promise.resolve(true)
        act(() => {
          answer = stub.handle!.beforeConfirm()
        })
        const checklist = await screen.findByRole('alertdialog')
        fireEvent.click(within(checklist).getAllByRole('button', { name: 'Show' })[0]!)
        // Show acts once the checklist's answer comes, after the click: in `act`, so its renders
        // and their effects — the page's key listener among them — are done before a key is pressed.
        expect(await act(() => answer)).toBe(false)
        await waitFor(() => expect(openRow()).toHaveTextContent(/^Pocket/))
        return { selection: viewer().selection, row: openRow()?.textContent }
      }
      const { unmount } = await openPage({ stage: 'review' })
      const fromNone = await showFirst()
      unmount()
      await openPage({ stage: 'review' })
      fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Folder 1' }))
      expect(await showFirst()).toEqual(fromNone)
      const folder1 = () => within(resultsTree()!).getByRole('button', { name: 'Folder 1' })
      expect(folder1()).toHaveAttribute('aria-pressed', 'true')
      // The feature, then the list, then the setup.
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(openRow()).toBeNull()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
      expect(folder1()).toHaveAttribute('aria-pressed', 'true')
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(folder1()).toHaveAttribute('aria-pressed', 'false')
    })

    it('lists on a locked revision too, read the same way', async () => {
      await openList({ locked: true })
      await clickPart(pick(2))
      expect(openRow()).toHaveTextContent(/^Pocket/)
    })
  })
})

describe('the part’s own groups in the plan tree', () => {
  const groupIn = (id: string) =>
    within(document.querySelector<HTMLElement>(`[data-part-group="${id}"]`)!)

  it('lists what Toolpath does not machine, then Ignore, in Review Plan, and Open then Ignore in Plan Part', async () => {
    await openPage({ stage: 'review' })
    const order = () =>
      [...document.querySelectorAll('[data-part-group]')].map((each) =>
        each.getAttribute('data-part-group'),
      )
    expect(order()).toEqual(['notMachined', 'ignored'])
    atStage('setup')
    expect(order()).toEqual(['open', 'ignored'])
  })

  it('opens Review Plan’s Ignore in place of an open setup, showing what is applied, not an ignore held in Plan Part (D-65)', async () => {
    await openPage({ draft: { ...draftOf(), done: [2], doneKernel: 'k1' } })
    // Held in Plan Part, not applied: region 5.
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    await clickPart(pick(5))
    fireEvent.click(footerButton('Ignore 1 region'))
    atStage('review')
    // The plan isn't of the draft now: its setup goes by its own name.
    const setup = () => within(resultsTree()!).getByRole('button', { name: /^(Folder|Setup) 1$/ })
    fireEvent.click(setup())
    expect(setup()).toHaveAttribute('aria-pressed', 'true')
    // Ignore shows what is applied in orange under Selected, which the view must be (D-65, D-77).
    chooseView('Selected')
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Ignore, 1' }))
    expect(setup()).toHaveAttribute('aria-pressed', 'false')
    expect(orangeRegions()).toEqual([2])
  })

  it('says Review Plan’s Ignore only shows: it is changed in Plan Part (D-65)', async () => {
    await openPage({
      stage: 'review',
      draft: { ...draftOf(), done: [5], doneKernel: 'k1' },
      count: 2,
    })
    await userEvent.hover(within(resultsTree()!).getByRole('button', { name: 'Ignore, 1' }))
    expect(
      await screen.findByText('Ignored regions, read-only here', {}, { timeout: 2000 }),
    ).toBeInTheDocument()
  })

  it('closes Review Plan’s Ignore on Escape, and never carries it into Plan Part (D-65)', async () => {
    // The view as the page opens it, Selected, where Ignore open is lit (D-65, D-75).
    await openPage({
      stage: 'review',
      draft: { ...draftOf(), done: [2, 5], doneKernel: 'k1' },
      count: 2,
      paintDefaults: true,
    })
    const row = () => within(resultsTree()!).getByRole('button', { name: 'Ignore, 2' })
    fireEvent.click(row())
    expect(row()).toHaveAttribute('aria-pressed', 'true')
    expect(viewShown()).toBe('Selected')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(row()).toHaveAttribute('aria-pressed', 'false')
    expect(orangeRegions()).toEqual([])
    // Opened again, then Plan Part: its Ignore is shut, nothing to stage into.
    fireEvent.click(row())
    atStage('setup')
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
    expect(within(planTree()).getByRole('button', { name: /^Ignore, / })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('shows a region picked from Plan Part’s Ignore alone, the tray’s orange back once it is put down (D-64)', async () => {
    await openPage({ draft: { ...draftOf(), done: [2, 5], doneKernel: 'k1' }, count: 2 })
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    expect(orangeRegions()).toEqual([2, 5])
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Ignore' }))
    fireEvent.click(groupIn('ignored').getByRole('button', { name: 'Region 5' }))
    expect(orangeRegions()).toEqual([5])
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(orangeRegions()).toEqual([2, 5])
  })

  it('lists Ignore in Review Plan to read: its rows select their region, with no ✕, Clear or Ignore mode', async () => {
    await openPage({
      stage: 'review',
      draft: { ...draftOf(), done: [2, 5], doneKernel: 'k1' },
      count: 2,
    })
    const row = within(resultsTree()!).getByRole('button', { name: 'Ignore, 2' })
    expect(screen.queryByRole('button', { name: 'Actions for Ignore' })).toBeNull()
    // Opened, it shows what is ignored, in orange, under Selected — and edits nothing (D-65). It
    // leaves the view as it was (D-77).
    chooseView('Selected')
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-pressed', 'true')
    expect(viewShown()).toBe('Selected')
    expect(orangeRegions()).toEqual([2, 5])
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-pressed', 'false')
    expect(stub.handle!.held).toBeNull()
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Expand Ignore' }))
    expect(
      groupIn('ignored')
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 2', 'Region 5'])
    expect(groupIn('ignored').queryByRole('button', { name: /^Take Region/ })).toBeNull()
    // A row selects its region as in Plan Part: the feature, else the face itself, outlined.
    fireEvent.click(groupIn('ignored').getByRole('button', { name: 'Region 2' }))
    expect(featureHeading(/^Pocket/)).toBeInTheDocument()
    expect(viewer().selection).toEqual(['c0ffee'])
    fireEvent.click(groupIn('ignored').getByRole('button', { name: 'Region 5' }))
    // In no feature, it has no status to say it is ignored: the section says so of the face.
    expect(
      within(featureSection()).getByText('Ignored: Toolpath leaves this face as it is.'),
    ).toBeInTheDocument()
    expect(within(featureSection()).queryByText(/^No feature includes this face/)).toBeNull()
    expect(viewer().pickedRegions).toEqual([5])
    // Selected, it is orange under every view (D-69).
    chooseView('Directions')
    expect(orangeRegions()).toEqual([5])
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
    expect(row).toHaveAttribute('aria-pressed', 'false')
    expect(stub.handle!.held).toBeNull()
    // Nothing held: back in Plan Part, there is nothing to apply.
    atStage('setup')
    expectNothingHeld()
  })

  it('lists why Toolpath does not machine, by reason; a reason pressed opens the list at its group', async () => {
    await openPage({ stage: 'review' })
    fireEvent.click(
      within(resultsTree()!).getByRole('button', { name: 'Expand Not machined by Toolpath' }),
    )
    const group = groupIn('notMachined')
    // The tree says why and how many; the list which features.
    expect(group.getAllByRole('listitem').map((each) => each.textContent)).toEqual([
      'Left out of the plan2',
      'Not part of any feature1',
    ])
    expect(group.queryByRole('button', { name: 'Pocket' })).toBeNull()
    // Resting on a reason names its features in a tooltip.
    const trigger = group
      .getByRole('button', { name: 'Left out of the plan' })
      .closest('[data-trigger]')!
    fireEvent.mouseEnter(trigger)
    const tip = await screen.findByText('Open pocket', { selector: 'li' })
    expect(tip.parentElement).toHaveTextContent(/^PocketOpen pocket$/)
    fireEvent.mouseLeave(trigger)
    const scrolled = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>()
    HTMLElement.prototype.scrollIntoView = scrolled
    const toTop = () =>
      scrolled.mock.calls.filter(([at]) => typeof at === 'object' && at.block === 'start').length
    fireEvent.click(group.getByRole('button', { name: 'Left out of the plan' }))
    expect(listButton()).toHaveAttribute('aria-pressed', 'true')
    expect(
      within(panel()).getByRole('region', { name: 'Left out of the plan' }),
    ).toBeInTheDocument()
    expect(openRow()).toBeNull()
    // Brought into view once: closed and opened again, the list starts at its top.
    expect(toTop()).toBe(1)
    fireEvent.click(listButton())
    fireEvent.click(listButton())
    expect(screen.getByRole('region', { name: /^Not machined ·/ })).toBeInTheDocument()
    expect(toTop()).toBe(1)
  })

  it('folds with the part in either view, and comes back as it unfolds', async () => {
    await openPage({ stage: 'review' })
    const groups = () => document.querySelectorAll('[data-part-group]').length
    expect(groups()).toBe(2)
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Collapse Bracket' }))
    expect(groups()).toBe(0)
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Expand Bracket' }))
    expect(groups()).toBe(2)
    // Plan Part's tray: Open, then Ignore.
    atStage('setup')
    expect(groups()).toBe(2)
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Collapse Bracket' }))
    expect(groups()).toBe(0)
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Bracket' }))
    expect(groups()).toBe(2)
  })

  it('opens Ignore from its row in Plan Part, the list having closed with Review Plan', async () => {
    await openList()
    atStage('setup')
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Ignore, 0' }))
    expect(screen.getByRole('region', { name: 'Ignore' })).toBeInTheDocument()
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 0' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Ignore, 0' }))
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
  })

  it('turns Ignore off when a folder is opened', async () => {
    await openPage()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Ignore, 0' }))
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 0' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Folder 1' }))
    await waitFor(() =>
      expect(within(planTree()).getByRole('button', { name: 'Ignore, 0' })).toHaveAttribute(
        'aria-pressed',
        'false',
      ),
    )
  })

  it('clears every ignored face from the Ignore row’s menu', async () => {
    await openPage({ draft: { ...draftOf(), done: [5], doneKernel: 'k1' }, count: 2 })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Ignore' }))
    expect(groupIn('ignored').getByText('Region 5')).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Actions for Ignore' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear ignored faces' }))
    // Review Plan reads the ignores as applied: the clear is held, so the face is still ignored.
    atStage('review')
    await waitFor(() =>
      expect(listButton()).toHaveAttribute('aria-label', 'Not machined by Toolpath, 2'),
    )
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [] })
    atStage('review')
    await waitFor(() =>
      expect(listButton()).toHaveAttribute('aria-label', 'Not machined by Toolpath, 3'),
    )
  })

  it('shows no face another kernel numbered as ignored: not counted, listed or painted', async () => {
    // Ignored under an earlier kernel's numbering; the part is read by k1 now.
    await openPage({ draft: { ...draftOf(), done: [5], doneKernel: 'k0' } })
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 0' })).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Ignore' }))
    expect(groupIn('ignored').getByText('None.')).toBeInTheDocument()
    expect(paintOf(5)?.color).not.toBe(DONE_COLOR)
  })

  it('lists, but neither ignores nor clears, on a locked revision', async () => {
    await openPage({ locked: true, draft: { ...draftOf(), done: [5], doneKernel: 'k1' }, count: 2 })
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 1' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Actions for Ignore' })).toBeNull()
  })

  it('cannot open the list with nothing in it', async () => {
    await openPage({
      stage: 'review',
      draft: { ...draftOf(), done: [2, 3, 4, 5], doneKernel: 'k1' },
      count: 0,
    })
    expect(listButton()).toBeDisabled()
  })

  it('closes Ignore as the part moves to Review Plan, where the list is: one at a time', async () => {
    await openPage()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Ignore, 0' }))
    showList()
    expect(panel()).toBeInTheDocument()
    atStage('setup')
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 0' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('counts and lists what it ignores in regions, each by its id, never a feature', async () => {
    // The pocket's two regions, ignored: listed as regions — not as the pocket.
    await openPage({ draft: { ...draftOf(), done: [2, 3], doneKernel: 'k1' }, count: 2 })
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 2' })).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Ignore' }))
    expect(
      groupIn('ignored')
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 2', 'Region 3'])
    expect(screen.getByText('2 regions ignored')).toBeInTheDocument()
  })

  it('takes a region out of Ignore by its row’s ✕, which Undo takes back', async () => {
    await openPage({ draft: { ...draftOf(), done: [2, 5], doneKernel: 'k1' }, count: 2 })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Ignore' }))
    fireEvent.click(groupIn('ignored').getByRole('button', { name: 'Take Region 5 out' }))
    // Nothing is written over the part (D-45): the list says it.
    expect(messages()).toBe('')
    expect(
      groupIn('ignored')
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 2'])
    fireEvent.click(undoButton())
    expect(groupIn('ignored').getByText('Region 5')).toBeInTheDocument()
    fireEvent.click(redoButton())
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [2], doneKernel: 'k1' })
  })

  it('offers no ✕ on an Ignore row on a locked revision', async () => {
    await openPage({ locked: true, draft: { ...draftOf(), done: [5], doneKernel: 'k1' }, count: 2 })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Ignore' }))
    expect(groupIn('ignored').queryByRole('button', { name: 'Take Region 5 out' })).toBeNull()
  })

  it('selects an Ignore row’s region on the part, nothing edited: the feature box shows the region', async () => {
    await openPage({ draft: { ...draftOf(), done: [2, 5], doneKernel: 'k1' }, count: 2 })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Ignore' }))
    // A tray row is its region, shown alone in the feature box, painted orange (D-37).
    fireEvent.click(groupIn('ignored').getByRole('button', { name: 'Region 2' }))
    expect(featureHeading(/^Region 2$/)).toBeInTheDocument()
    expect(within(featureSection()).getByText('Ignored')).toBeInTheDocument()
    expect(orangeRegions()).toEqual([2])
    fireEvent.click(groupIn('ignored').getByRole('button', { name: 'Region 5' }))
    expect(featureHeading(/^Region 5$/)).toBeInTheDocument()
    expect(within(featureSection()).getByRole('button', { name: 'Unignore' })).toBeInTheDocument()
    expect(orangeRegions()).toEqual([5])
    // Ignore stays as it was, and nothing is held.
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 2' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(stub.handle!.held).toBeNull()
    expectNothingHeld()
  })

  it('offers no Clear with nothing ignored', async () => {
    await openPage()
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 0' })).not.toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Actions for Ignore' })).toBeNull()
  })

  it('can still be closed once the plan can no longer be changed, but not opened again', async () => {
    const { rerender } = await openPage()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Ignore, 0' }))
    rerender(page(true))
    // Nothing held: the panel stays, to be closed from its row.
    const ignore = within(planTree()).getByRole('button', { name: 'Ignore, 0' })
    expect(ignore).toHaveAttribute('aria-pressed', 'true')
    expect(ignore).not.toBeDisabled()
    fireEvent.click(ignore)
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
    expect(ignore).toHaveAttribute('aria-pressed', 'false')
    expect(ignore).toBeDisabled()
  })
})

describe('Ignore', () => {
  const ignorePanel = () => within(screen.getByRole('region', { name: 'Ignore' }))
  const openIgnore = async (options?: Parameters<typeof openPage>[0]) => {
    await openPage(options)
    openIgnoreTray()
  }
  /**
   * The tray box's footer: Confirm named for what it does (D-32). It closes the tray; opened
   * again, the tray goes on from there.
   */
  const confirmAs = (name: string) => {
    fireEvent.click(ignorePanel().getByRole('button', { name }))
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
    openIgnoreTray()
  }
  /** The tray's selected regions, as its chips list them; struck through where ignored already. */
  const chips = () =>
    ignorePanel()
      .queryAllByRole('listitem')
      .map(
        (each) =>
          `${each.textContent}${each.className.includes('line-through') ? ' (struck)' : ''}`,
      )
  /** Shift held over the part, as the page reads it from the keyboard (D-31). */
  const holdShift = (on: boolean) => fireEvent[on ? 'keyDown' : 'keyUp'](window, { key: 'Shift' })

  it('cuts what is left of a feature it takes a face from into features Toolpath can read, saying so first (D-80, D-85)', async () => {
    // A chamfer's band of faces read from +Z: 5 touches 2 and 4, which don't touch each other, and
    // no other reading from +Z lies in 2 and 4.
    stub.model = {
      ...MODEL,
      features: [
        { tag: 'band', featureType: 'chamfer', regionIdxs: [2, 4, 5], machiningDirection: up },
        ...MODEL.features,
      ],
    }
    await openIgnore({ draft: draftOf(['band']), count: 2 })
    act(() =>
      viewer().onFaceGraph?.(
        new Map([
          [2, new Map([[5, 90]])],
          [
            5,
            new Map([
              [2, 90],
              [4, 90],
            ]),
          ],
          [4, new Map([[5, 90]])],
        ]),
      ),
    )
    await clickPart(pick(5))
    // Marked on the chip that splits it, not said in a line (D-82).
    const chip = within(ignorePanel().getByRole('list', { name: 'Selected regions' })).getByRole(
      'listitem',
    )
    expect(
      within(chip).getByRole('img', { name: 'Chamfer (Folder 1) splits into 2 features.' }),
    ).toBeInTheDocument()
    expect(ignorePanel().queryByText(/splits into/)).toBeNull()
    confirmAs('Ignore 1 region')
    const expand = within(planTree()).queryByRole('button', { name: 'Expand Folder 1' })
    if (expand) {
      fireEvent.click(expand)
    }
    // Two pieces that would read the same, each named with its region (D-83).
    expect(
      within(planTree()).getByRole('button', { name: 'Chamfer (custom) · region 2' }),
    ).toBeInTheDocument()
    expect(
      within(planTree()).getByRole('button', { name: 'Chamfer (custom) · region 4' }),
    ).toBeInTheDocument()
    // One undo step puts the chamfer back whole.
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('button', { name: /Chamfer \(custom\)/ })).toBeNull()
    fireEvent.click(redoButton())
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toEqual([
      { regions: [2], preparationId: 'prep-1' },
      { regions: [4], preparationId: 'prep-1' },
    ])
  })

  it('keeps what is left of a feature as one until the viewer hands over which faces touch', async () => {
    stub.model = {
      ...MODEL,
      features: [
        { tag: 'band', featureType: 'chamfer', regionIdxs: [2, 4, 5], machiningDirection: up },
        ...MODEL.features,
      ],
    }
    await openIgnore({ draft: draftOf(['band']), count: 2 })
    await clickPart(pick(5))
    expect(ignorePanel().queryByRole('img', { name: /splits into/ })).toBeNull()
    confirmAs('Ignore 1 region')
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.custom).toEqual([
      { regions: [2, 4], preparationId: 'prep-1' },
    ])
  })

  it('is Plan Part’s: it closes as the part moves to Review Plan, what it ignored still held', async () => {
    await openIgnore()
    await clickPart(pick(5))
    confirmAs('Ignore 1 region')
    // Opened again, Ignore selects every region it ignores (D-62).
    expect(orangeRegions()).toEqual([5])
    atStage('review')
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
    // Review Plan lists the faces ignored as applied, to read: the held one is not the plan's yet.
    expect(within(resultsTree()!).getByRole('button', { name: 'Ignore, 0' })).toBeDisabled()
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')
    atStage('setup')
    expect(within(planTree()).getByRole('button', { name: /^Ignore, / })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(paintOf(5)?.color).toBe(DONE_COLOR)
  })

  it('stages what a click selects until Confirm, and holds it then until Apply, which moves the part on', async () => {
    await openIgnore()
    await clickPart(pick(5))
    // Staged: orange on the part (D-37), in the box, nothing held yet (D-13).
    expect(chips()).toEqual(['Region 5'])
    expect(orangeRegions()).toEqual([5])
    expect(paintOf(5)?.color).not.toBe(DONE_COLOR)
    expectNothingHeld()
    confirmAs('Ignore 1 region')
    // Confirmed: ignored at once — selected, as Ignore selects all it ignores (D-62) — on the
    // server only with Apply.
    expect(chips()).toEqual([])
    expect(orangeRegions()).toEqual([5])
    expect(stub.server?.done).toEqual([])
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [5], doneKernel: 'k1' })
    expectNothingHeld()
    // The server moved the part on with the save: Review Plan, Ignore closed with Plan Part.
    atStage('review')
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
    // Review Plan's results, once read again for the run applied.
    await waitFor(() => expect(resultsTree()).not.toBeNull())
  })

  it('puts the plan back on Discard, the panel still open', async () => {
    await openIgnore()
    await clickPart(pick(5))
    confirmAs('Ignore 1 region')
    fireEvent.click(discardButton())
    expect(screen.getByRole('region', { name: 'Ignore' })).toBeInTheDocument()
    expect(paintOf(5)?.color).not.toBe(DONE_COLOR)
    // No status line in Plan Part (D-45).
    expect(messages()).toBe('')
    expect(stub.server?.done).toEqual([])
    expectNothingHeld()
  })

  it('collects a region on a click, which a second lets go; Confirm names what it does, and a right click is nothing', async () => {
    await openIgnore()
    const footer = () => ignorePanel().getByRole('button', { name: /^(Confirm|Ignore|Stop)/ })
    // Nothing staged: the footer is there, disabled (D-32).
    expect(footer()).toHaveTextContent('Confirm')
    expect(footer()).toBeDisabled()
    expect(ignorePanel().getByRole('button', { name: 'Discard' })).toBeDisabled()
    await clickPart(rightPick(5))
    expect(chips()).toEqual([])
    await clickPart(pick(5))
    expect(footer()).toHaveTextContent('Ignore 1 region')
    expect(footer()).not.toBeDisabled()
    await clickPart(pick(5))
    expect(chips()).toEqual([])
    expect(footer()).toBeDisabled()
    await clickPart(pick(5))
    await clickPart(pick(6))
    confirmAs('Ignore 2 regions')
    expect(orangeRegions()).toEqual([5, 6])
    expect(applyButton()).not.toBeDisabled()
    // Selected again, ignored regions are struck through and Confirm stops ignoring them.
    await clickPart(pick(5))
    await clickPart(pick(1))
    expect(chips()).toEqual(['Region 1', 'Region 5 (struck)'])
    expect(footer()).toHaveTextContent('Ignore 1 · unignore 1')
    // On the part, one staged to stop is bare — no hatch — the rest selected (D-62, D-63).
    expect(orangeRegions()).toEqual([1, 6])
    expect(paintOf(5)).toBeUndefined()
    expect(viewer().regionHatches ?? []).toEqual([])
    await clickPart(pick(1))
    confirmAs('Stop ignoring 1 region')
    expect(orangeRegions()).toEqual([6])
  })

  it('stops ignoring regions ignored before it opened, one edit on Confirm', async () => {
    await openIgnore({ draft: { ...draftOf(), done: [5], doneKernel: 'k1' }, count: 2 })
    await clickPart(pick(5))
    expect(chips()).toEqual(['Region 5 (struck)'])
    confirmAs('Stop ignoring 1 region')
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [] })
  })

  it('ignores one region, whatever features read it, with no choice to make', async () => {
    await openIgnore()
    // Region 3 is the pocket's and the floor's: a click takes the region, and only it.
    await clickPart(pick(3))
    expect(screen.queryByRole('menu')).toBeNull()
    confirmAs('Ignore 1 region')
    expect(applyButton()).not.toBeDisabled()
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [3], doneKernel: 'k1' })
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 1' })).toBeInTheDocument()
  })

  it('leaves what’s left of a pin as a custom feature, and paints its ignored face slate', async () => {
    await openIgnore({ draft: draftOf(['c0ffee']) })
    await clickPart(pick(2))
    confirmAs('Ignore 1 region')
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [2] })
    // Ignore outranks a pin (D-40): region 3, what's left of the pocket, is the folder's own now.
    atStage('setup')
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toEqual([{ regions: [3], preparationId: 'prep-1' }])
    expect(paintOf(2)?.color).toBe(DONE_COLOR)
    expect(paintOf(3)).toEqual({ region: 3, color: 1, weight: 0.85 })
  })

  it('unpins a feature whose every face it ignores, until Discard: the ignore wins', async () => {
    // Toolpath's facing feature 'floor' (face 3 alone) is pinned in Folder 1 — what QC saw.
    const plan = planOf([
      {
        idx: 0,
        direction: up,
        statedSetup: 0,
        unmachined: [],
        actions: [{ idx: 0, toolName: 'T1', featureTags: ['floor'] }],
      },
    ])
    await openIgnore({ plan, draft: draftOf(['floor']), count: 4 })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    const folder = () => within(document.querySelector<HTMLElement>('[data-setup-row="f1"]')!)
    expect(folder().getByRole('button', { name: 'Face' })).toBeInTheDocument()
    // Ignore leaves the view as it was (D-77). Under Selected it paints only what it ignores: the
    // pins are Directions'.
    expect(viewShown()).toBe('Directions')
    chooseView('Selected')
    expect(paintOf(3)).toBeUndefined()
    chooseView('Directions')
    expect(paintOf(3)).toEqual({ region: 3, color: 1, weight: 0.85 })
    await clickPart(pick(3))
    confirmAs('Ignore 1 region')
    expect(folder().queryByRole('button', { name: 'Face' })).toBeNull()
    // Ignored, and selected as Ignore selects all it ignores (D-62).
    expect(orangeRegions()).toEqual([3])
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 1' })).toBeInTheDocument()
    expect(screen.getByText('1 region ignored')).toBeInTheDocument()
    fireEvent.click(discardButton())
    expect(folder().getByRole('button', { name: 'Face' })).toBeInTheDocument()
    expect(paintOf(3)).toEqual({ region: 3, color: 1, weight: 0.85 })
    expect(foldersOf(stub.server)[0]?.features).toEqual(['floor'])
  })

  it('ignores exactly the region clicked, not the CAD face it was split from', async () => {
    await openIgnore()
    // Region 6 and region 4 are one CAD face: only 6 is taken.
    act(() => viewer().onHoverFeature?.(pick(6)))
    expect(hoverLit()).toEqual([6])
    await clickPart(pick(6))
    confirmAs('Ignore 1 region')
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [6], doneKernel: 'k1' })
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 1' })).toBeInTheDocument()
    expect(screen.getByText('1 region ignored')).toBeInTheDocument()
  })

  it('takes a whole feature on a Shift-click, its regions exactly; hover follows Shift (D-31)', async () => {
    await openIgnore({ draft: { ...draftOf(), done: [2, 3], doneKernel: 'k1' }, count: 2 })
    // The pointer lights what a click takes: the region. Shift held, with no move, the feature:
    // 'planned', regions 1 and 6 — not region 4, which only shares a CAD face with 6.
    act(() => viewer().onHoverFeature?.(pick(1)))
    expect(hoverLit()).toEqual([1])
    holdShift(true)
    expect(hoverLit()).toEqual([1, 6])
    holdShift(false)
    expect(hoverLit()).toEqual([1])
    await clickPart(shiftPick(1))
    expect(chips()).toEqual(['Region 1', 'Region 6'])
    // The pocket, ignored already, joins whole and is struck through: Confirm does both.
    await clickPart(shiftPick(2))
    expect(chips()).toEqual(['Region 1', 'Region 2 (struck)', 'Region 3 (struck)', 'Region 6'])
    confirmAs('Ignore 2 · unignore 2')
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 2' })).toBeInTheDocument()
    expect(screen.getByText('2 regions ignored')).toBeInTheDocument()
  })

  it('toggles a whole feature on a Shift-click: every region selected already, they all come out (D-31)', async () => {
    await openIgnore()
    await clickPart(pick(1))
    await clickPart(shiftPick(1))
    expect(chips()).toEqual(['Region 1', 'Region 6'])
    await clickPart(shiftPick(6))
    expect(chips()).toEqual([])
    // No feature reads region 5: a Shift-click takes just the region.
    await clickPart(shiftPick(5))
    expect(chips()).toEqual(['Region 5'])
  })

  /** Region 2 is the pocket's (2, 3), the wall's (2, 3, 7) and a profile's; region 4 the slot's alone. */
  const sharedOwners = () => {
    stub.model = {
      ...MODEL,
      regions: [...MODEL.regions, { idx: 7, area: 15, shapeKind: 'Plane' }],
      features: [
        ...MODEL.features,
        { tag: 'wall', featureType: 'wall', regionIdxs: [2, 3, 7], machiningDirection: up },
        {
          tag: 'profile',
          featureType: 'profile',
          regionIdxs: [1, 2, 3, 6, 7],
          machiningDirection: up,
        },
      ],
    }
  }

  it('asks in the pop-up where a Shift-click could mean several features, each lit as it is hovered (D-15)', async () => {
    sharedOwners()
    await openIgnore()
    act(() => viewer().onHoverFeature?.(pick(2)))
    // Where the click would ask, hover lights just the region.
    holdShift(true)
    expect(hoverLit()).toEqual([2])
    holdShift(false)
    await clickPart(shiftPick(2))
    const popup = within(screen.getByRole('menu', { name: 'Region 2 is in 3 features' }))
    const choices = popup
      .getAllByRole('menuitem')
      .filter((each) => each.hasAttribute('data-choice-row'))
    expect(choices.map((each) => each.textContent)).toEqual([
      'Pocket2 regions · from +Z',
      'Wall3 regions · from +Z',
      'Profile5 regions · from +Z',
    ])
    // Focus moves in; ↓ moves from row to row, lit on the part in orange.
    await waitFor(() =>
      expect(screen.getByRole('menu').contains(document.activeElement)).toBe(true),
    )
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(choices[0])
    fireEvent.keyDown(choices[0]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(choices[1])
    expect(
      (viewer().regionHighlights ?? [])
        .filter((each) => each.color === 0xf97316 && each.weight === 0.9)
        .map((each) => each.region)
        .sort((a, b) => a - b),
    ).toEqual([2, 3, 7])
    fireEvent.click(choices[1]!)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(chips()).toEqual(['Region 2', 'Region 3', 'Region 7'])
    // Escape cancels the pop-up, and nothing more.
    await clickPart(shiftPick(1))
    expect(screen.getByRole('menu', { name: 'Region 1 is in 2 features' })).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(chips()).toEqual(['Region 2', 'Region 3', 'Region 7'])
    // Region 4 is the slot's alone: no pop-up.
    await clickPart(shiftPick(4))
    expect(screen.queryByRole('menu')).toBeNull()
    confirmAs('Ignore 4 regions')
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [2, 3, 4, 7], doneKernel: 'k1' })
  })

  it('leaves what the Open tray collects to Toolpath, out of every folder and Ignore (workflow 7)', async () => {
    await openPage({ draft: { ...draftOf(['c0ffee']), done: [5], doneKernel: 'k1' }, count: 2 })
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Toolpath Decides, / }))
    const tray = () => within(screen.getByRole('region', { name: 'Toolpath Decides' }))
    expect(tray().getByRole('button', { name: 'Confirm' })).toBeDisabled()
    // Every open region selected as it opens (D-62).
    expect(orangeRegions()).toEqual([1, 4, 6])
    await clickPart(pick(2))
    await clickPart(pick(5))
    // An open region clicked stays: it can't be taken out of what Toolpath decides.
    await clickPart(pick(1))
    expect(
      tray()
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 2', 'Region 5'])
    expect(orangeRegions()).toEqual([1, 2, 4, 5, 6])
    expectNothingHeld()
    fireEvent.click(tray().getByRole('button', { name: 'Leave 2 to Toolpath' }))
    // Confirm closes the tray.
    expect(screen.queryByRole('region', { name: 'Toolpath Decides' })).toBeNull()
    await applyPlan()
    // The pocket lost region 2, what's left of it its folder's own; region 5 is no longer ignored.
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toEqual([{ regions: [3], preparationId: 'prep-1' }])
    expect(stub.server?.done).toEqual([])
  })

  it('keeps you there with something staged: the box turns orange and says Confirm or Discard first (D-34)', async () => {
    await openIgnore()
    await clickPart(pick(5))
    // Another folder, the tray row, the box's ✕, Undo, Escape-to-close: each waits.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Folder 1' }))
    expect(screen.getByRole('region', { name: 'Ignore' })).toBeInTheDocument()
    expect(ignorePanel().getByText('Confirm or Discard first.')).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    fireEvent.click(ignorePanel().getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('region', { name: 'Ignore' })).toBeInTheDocument()
    // Escape discards what's staged first, as the footer's Discard does; then closes the box.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(chips()).toEqual([])
    expect(screen.getByRole('region', { name: 'Ignore' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
  })

  it('is left freely once confirmed, what it ignored held for Apply', async () => {
    await openIgnore()
    await clickPart(pick(5))
    confirmAs('Ignore 1 region')
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Folder 1' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
    chooseView('Directions')
    expect(paintOf(5)?.color).toBe(DONE_COLOR)
    expect(stub.server?.done).toEqual([])
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [5], doneKernel: 'k1' })
    expect(stub.handle!.held).toBeNull()
  })
})

describe('while Toolpath works on the part', () => {
  /** Planned, its times on the way: the plan is there to edit, a save planned once the run lands. */
  const planning = { ...PART, planned: true, state: { kind: 'planning' } } as PartSummary
  /** Its first plan on its way, nothing planned yet: its model is read, so the plan is edited. */
  const unplanned = { ...planning, planned: false } as PartSummary
  /** Its model still being read: nothing to state a plan against, so the page is locked. */
  const analyzing = { ...unplanned, state: { kind: 'analyzing' } } as PartSummary
  const working = 'Locked while Toolpath works on the part'

  it('edits the plan once the model is read, planned or not, and locks it while it is read', async () => {
    await openPage({ part: planning })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add setup' })).toBeInTheDocument()
    showPart(unplanned)
    expect(screen.getByRole('button', { name: 'Add setup' })).not.toBeDisabled()
    showPart(analyzing)
    expect(screen.queryByRole('button', { name: 'Add setup' })).toBeNull()
    showPart(unplanned)
    // Review Plan waits for the run: no list of the last one's to read meanwhile.
    atStage('review')
    expect(screen.queryByRole('button', { name: /^Not machined by Toolpath/ })).toBeNull()

    showPart(PART)
    await waitFor(() => expect(listButton()).toBeInTheDocument())
    fireEvent.click(listButton())
    await waitFor(() =>
      expect(screen.getByRole('region', { name: /^Not machined ·/ })).toBeInTheDocument(),
    )
    // Folders are added in Plan Part; Review Plan is read-only.
    expect(screen.queryByRole('button', { name: 'Add setup' })).toBeNull()
    atStage('setup')
    expect(screen.getByRole('button', { name: 'Add setup' })).toBeInTheDocument()
  })

  it('says why an Apply was refused, keeping the edits for the next, which lands', async () => {
    await openPage()
    const refusal = 'Toolpath is planning this part. Try again once it is.'
    stub.refuse = new ApiError(refusal, 409, { error: 'updating' })
    await ignorePocket()
    fireEvent.click(applyButton())
    expect(await screen.findByText(refusal)).toBeInTheDocument()
    expect(stub.server).toMatchObject({ done: [] })
    // The edit is still on screen, held for the next Apply: Ignore, open, selects it.
    expect(orangeRegions()).toEqual([2, 3])
    expect(applyButton()).not.toBeDisabled()
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')

    // With Toolpath done: the same edit goes again, and lands.
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [2, 3], doneKernel: 'k1' })
    expect(screen.queryByText(refusal)).toBeNull()
    expect(stub.handle!.held).toBeNull()
  })

  it('keeps edits held while the plan locks, applying nothing, for once it unlocks', async () => {
    await openPage()
    await ignorePocket()
    showPart(analyzing)
    await expectGreyed(applyButton(), working)
    await expectGreyed(discardButton(), working)
    chooseView('Directions')
    expect(paintOf(2)?.color).toBe(DONE_COLOR)
    expect(stub.server).toMatchObject({ done: [] })

    // Read, its first plan still on the way: what is held is applied.
    showPart(unplanned)
    await waitFor(() => expect(applyButton()).not.toBeDisabled())
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [2, 3], doneKernel: 'k1' })
  })

  it('offers no Auto setups or Auto plan while the first plan is on its way', async () => {
    await openPage({
      part: unplanned,
      plan: null,
      mountAt: 'setup',
      draft: { ...draftOf(), ...planOfFolders([]), changed: true },
    })
    expect(screen.getByRole('button', { name: 'Add setup' })).not.toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Auto setups' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Auto plan' })).toBeNull()
  })

  it('offers Auto folders and Auto plan once the plan has landed, its times on the way', async () => {
    const autoFolders = () => screen.getByRole('button', { name: 'Auto setups' })
    const autoPlan = () => screen.getByRole('button', { name: 'Auto plan' })
    await openPage({
      mountAt: 'setup',
      part: planning,
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    // The plan in hand is of the draft as saved.
    await waitFor(() => expect(autoFolders()).not.toBeDisabled())
    fireEvent.click(autoPlan())
    // Nothing is written over the part in Plan Part (D-45).
    expect(messages()).toBe('')
    chooseView('Directions')
    expect([...pinnedRegions()].sort((a, b) => a - b)).toEqual([1, 4, 6])
    expect(applyButton()).not.toBeDisabled()
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => [setup.direction, setup.features])).toEqual([
      [up, ['planned']],
      [side, ['slot']],
    ])
  })
})

describe('taking work out of a folder', () => {
  // Toolpath cuts the pocket; it is pinned too, beside the slot.
  const plan = planOf([
    {
      idx: 0,
      direction: up,
      statedSetup: 0,
      unmachined: [],
      actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'c0ffee'] }],
    },
  ])
  const expandFolder = () =>
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))

  it('unpins the row, bare again whatever Toolpath cuts; Delete on a row does the same', async () => {
    await openPage({ plan, draft: draftOf(['c0ffee', 'floor']), count: 2 })
    expandFolder()
    fireEvent.click(screen.getByRole('button', { name: 'Take Pocket out' }))
    await waitFor(() => expect(pinnedRegions()).not.toContain(2))
    expect(paintOf(2)).toBeUndefined()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Face' }))
    fireEvent.keyDown(window, { key: 'Delete' })
    // Nothing is written over the part in Plan Part (D-45).
    expect(messages()).toBe('')
    await applyPlan()
    expect(foldersOf(stub.server)[0]).toEqual({
      id: 'f1',
      name: 'Folder 1',
      direction: up,
      features: [],
      groups: [],
    })
  })
})

describe('the model’s paint', () => {
  it('paints the open folder’s pins a little lighter than the part level paints them', async () => {
    await openPage({ draft: draftOf(['c0ffee']) })
    expect(paintOf(2)).toEqual({ region: 2, color: 1, weight: 0.85 })
    openFolder()
    expect(paintOf(2)).toEqual({ region: 2, color: 1, weight: 0.8 })
    expect(paintOf(3)).toEqual({ region: 3, color: 1, weight: 0.8 })
  })

  it('paints a pin in full in its folder’s colour, and what Toolpath cuts unpinned not at all', async () => {
    // Toolpath cuts 'planned' (face 1) from +Z; the pocket (faces 2, 3) is pinned in the same folder.
    await openPage({ draft: draftOf(['c0ffee']) })
    expect(paintOf(1)).toBeUndefined()
    expect(paintOf(2)).toEqual({ region: 2, color: 1, weight: 0.85 })
    expect(paintOf(3)).toEqual({ region: 3, color: 1, weight: 0.85 })
    // Not machined is a result, not a constraint: nothing is red.
    expect(red()).toEqual([])
    expect(screen.getByText('1 pinned')).toBeInTheDocument()
    expect(screen.getByText('3 left to Toolpath')).toBeInTheDocument()
  })

  it('shows secondary direction hatching on shared faces when the part row is clicked', async () => {
    stub.model = {
      ...MODEL,
      features: [
        ...MODEL.features,
        { tag: 'side-floor', featureType: 'face', regionIdxs: [3], machiningDirection: side },
      ],
    }
    await openPage({
      draft: {
        ...draftOf(['c0ffee']),
        ...planOfFolders([
          ...foldersOf(draftOf(['c0ffee'])),
          {
            id: 'f2',
            name: 'Folder 2',
            direction: side,
            features: ['side-floor'],
            groups: [],
          },
        ]),
      },
    })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    // Selected, a folder opened: its own work alone, no other folder's hatch (D-63) — and gray on
    // what +X can't reach: all but the slot (4) and the floor (3) read from it (D-70).
    chooseView('Selected')
    expect(paintOf(3)?.color).toBe(2)
    expect(viewer().regionHatches).toEqual([])
    expect([1, 2, 5, 6].map((region) => paintOf(region)?.color)).toEqual(
      Array(4).fill(OTHER_FOLDER_COLOR),
    )
    expect(paintOf(4)).toBeUndefined()
    chooseView('Directions')
    expect(paintOf(3)?.color).toBe(2)
    expect(viewer().regionHatches).toContainEqual({ region: 3, color: 1 })
    expect([1, 2, 5, 6].map((region) => paintOf(region)?.color)).toEqual(
      Array(4).fill(OTHER_FOLDER_COLOR),
    )

    // The part row leaves the view as it was (D-77): Directions, each folder in its colour; Selected
    // bare, hatches and all.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Bracket' }))
    expect(viewShown()).toBe('Directions')
    expect(paintOf(3)).toEqual({ region: 3, color: 1, weight: 0.85 })
    expect(viewer().regionHatches).toEqual([{ region: 3, color: 2 }])
    chooseView('Selected')
    expect(viewer().regionHatches).toEqual([])
  })

  it('leaves another folder’s face bare under its hatch where the open folder reaches it, dark gray where not (D-70)', async () => {
    stub.model = {
      ...MODEL,
      features: [
        ...MODEL.features,
        { tag: 'side-floor', featureType: 'face', regionIdxs: [3], machiningDirection: side },
      ],
    }
    await openPage({
      draft: {
        ...draftOf([]),
        ...planOfFolders([
          ...foldersOf(draftOf([])),
          {
            id: 'f2',
            name: 'Folder 2',
            direction: side,
            features: ['side-floor', 'slot'],
            groups: [],
          },
        ]),
      },
    })
    openFolder()
    chooseView('Directions')
    // The floor (3) is read from +Z too: bare, hatched in Folder 2's colour.
    expect(paintOf(3)).toBeUndefined()
    expect(viewer().regionHatches).toContainEqual({ region: 3, color: 2 })
    // The slot (4) is read from +X alone: dark gray under the same hatch.
    expect(paintOf(4)?.color).toBe(OTHER_FOLDER_COLOR)
    expect(viewer().regionHatches).toContainEqual({ region: 4, color: 2 })
  })

  it('grays what the open folder can’t reach, but no face the plan paints, nor what a trimmed feature reaches (D-70)', async () => {
    // Toolpath's plan trimmed a feature from +Z on face 5, which no report feature has; face 6 is
    // ignored. +Z reads neither the slot (4) nor face 6.
    const plan: EnginePlan = {
      ...PLAN,
      trimmedFeatures: [
        {
          featureTag: 'restT',
          featureType: 'face',
          machiningDirection: up,
          regionIdxs: [5],
          fromFeatureTag: 'c0ffee',
        },
      ],
    }
    stub.model = {
      ...MODEL,
      features: MODEL.features.map((feature) =>
        feature.tag === 'planned' ? { ...feature, regionIdxs: [1] } : feature,
      ),
    }
    await openPage({ plan, draft: { ...draftOf(), done: [6], doneKernel: 'k1' } })
    openFolder()
    expect(paintOf(4)?.color).toBe(OTHER_FOLDER_COLOR)
    expect(paintOf(5)).toBeUndefined()
    chooseView('Directions')
    const paintsOf = (region: number) =>
      (viewer().regionHighlights ?? []).filter((each) => each.region === region)
    expect(paintsOf(6).map((each) => each.color)).toEqual([DONE_COLOR])
    expect(paintsOf(4).map((each) => each.color)).toEqual([OTHER_FOLDER_COLOR])
  })

  it('keeps another folder’s gray under Directions where the open folder’s direction reads nothing yet (D-70)', async () => {
    const away = { x: 0, y: -1, z: 0 }
    await openPage({
      draft: {
        ...draftOf(['c0ffee']),
        ...planOfFolders([
          ...foldersOf(draftOf(['c0ffee'])),
          { id: 'f2', name: 'Folder 2', direction: away, features: [], groups: [] },
        ]),
      },
    })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    chooseView('Directions')
    expect(paintOf(2)?.color).toBe(OTHER_FOLDER_COLOR)
  })

  describe('as each view opens', () => {
    const directions = () => directionsButton()!
    const dfmToggle = () => dfmButton()
    /** Choose DFM once Review Plan offers it: the page never lands on it by itself (D-75). */
    const chooseDfm = async () => {
      await waitFor(() => expect(dfmToggle()).toBeDefined())
      chooseView('Rules')
    }
    const dfmPaintOn = (tag: string) =>
      (viewer().highlights ?? []).filter((each) => each.tag === tag).map((each) => each.color)
    const autoButton = (name: string) => screen.getByRole('button', { name })
    /** The pocket from +Z and a floor sharing its face 3 from the side, each its own setup. */
    const sharedFace = () => {
      stub.model = {
        ...MODEL,
        features: [
          ...MODEL.features,
          { tag: 'side-floor', featureType: 'face', regionIdxs: [3], machiningDirection: side },
        ],
      }
      return planOf([
        {
          idx: 0,
          direction: up,
          statedSetup: 0,
          unmachined: [],
          actions: [{ idx: 0, toolName: 'T1', featureTags: ['c0ffee'] }],
        },
        {
          idx: 1,
          direction: side,
          unmachined: [],
          actions: [{ idx: 0, toolName: 'T1', featureTags: ['side-floor'] }],
        },
      ])
    }

    /** What `FLAGGED` says of the planned face, said of another feature instead. */
    const flaggedOn = (tag: string, also = {}) =>
      ({
        ...FLAGGED,
        dfm: {
          ...FLAGGED.dfm!,
          flags: [{ ...FLAGGED.dfm!.flags[0]!, key: tag, tag, tags: [tag], ...also }],
        },
      }) as EstimateStatePayload
    /** A feature not machined, as the server flags it, and any other rule it breaks. */
    const uncutOn = (tag: string, ...also: Array<typeof LD_HIT>) =>
      flaggedOn(tag, {
        color: 'red',
        unmachined: true,
        hits: [{ ...LD_HIT, metric: UNMACHINED_METRIC.key }, ...also],
      })
    const oneSetup = (featureTags: Array<string>) =>
      planOf([
        {
          idx: 0,
          direction: up,
          statedSetup: 0,
          unmachined: [],
          actions: [{ idx: 0, toolName: 'T1', featureTags }],
        },
      ])
    /** The planned face and the pocket: the slot and face 5 are left. */
    const PLAN_WITH_POCKET = oneSetup(['planned', 'c0ffee'])
    /** The planned face and the floor, which is the pocket's face 3: its face 2 is left. */
    const PLAN_OF_FLOOR = oneSetup(['planned', 'floor'])
    /** Every feature: only face 5, in none, is left. */
    const PLAN_OF_ALL = oneSetup(['planned', 'c0ffee', 'slot'])

    it('shows no view toggle until there is a plan: a folder in Plan Part', async () => {
      await openPage({
        mountAt: 'setup',
        draft: { ...draftOf(), ...planOfFolders([]) },
        paintDefaults: true,
      })
      expect(viewToggle()).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Auto setups' }))
      await waitFor(() => expect(viewToggle()).not.toBeNull())
    })

    it('opens Plan Part straight on Selected, direction colours off', async () => {
      await openPage({ mountAt: 'setup', draft: draftOf(['c0ffee']), paintDefaults: true })
      expect(viewShown()).toBe('Selected')
      expect(directions().pressed).toBe(false)
      await waitFor(() => expect(screen.getByText('1 pinned')).toBeInTheDocument())
      expect(paintOf(2)).toBeUndefined()
    })

    it('leaves a pin bare in Plan Part, counted all the same, until direction colours are pressed', async () => {
      await openPage({ draft: draftOf(['c0ffee']), paintDefaults: true })
      expect(directions().pressed).toBe(false)
      expect(painted()).toEqual([])
      expect(viewer().regionHatches).toEqual([])
      expect(screen.getByText('1 pinned')).toBeInTheDocument()
      act(() => directions().onClick())
      expect(paintOf(2)).toEqual({ region: 2, color: 1, weight: 0.85 })
    })

    it('leaves Selected bare at the part level, ignored faces too; a folder opened shows its own work alone (D-63)', async () => {
      await openPage({
        draft: { ...draftOf(['c0ffee']), done: [5], doneKernel: 'k1' },
        count: 2,
        paintDefaults: true,
      })
      expect(viewShown()).toBe('Selected')
      expect(paintOf(5)).toBeUndefined()
      expect(paintOf(2)).toBeUndefined()
      // Opening a folder leaves the view as it was (D-77).
      openFolder()
      expect(viewShown()).toBe('Selected')
      expect(paintOf(2)?.color).toBe(1)
      // Ignored face 5 is no feature's from +Z: gray, as +Z can't reach it (D-70).
      expect(paintOf(5)?.color).toBe(OTHER_FOLDER_COLOR)
      chooseView('Directions')
      expect(paintOf(5)?.color).toBe(DONE_COLOR)
    })

    it('draws every setup’s arrow, nothing open, in Directions only; an open setup’s, or one pointed at, in either', async () => {
      await openPage({
        draft: {
          ...draftOf(['c0ffee']),
          ...planOfFolders([
            ...foldersOf(draftOf(['c0ffee'])),
            { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
          ]),
        },
        count: 3,
        paintDefaults: true,
      })
      expect(viewShown()).toBe('Selected')
      expect(viewer().arrows).toEqual([])
      expect(viewer().arrowsOff).toBe(NO_ARROWS)
      // A row pointed at still bounces its arrow.
      const row = document.querySelector<HTMLElement>('[data-folder-row="f2"]')!
      fireEvent.pointerEnter(row)
      expect(viewer().arrows).toEqual([1])
      fireEvent.pointerLeave(row)
      openFolder()
      expect(viewer().arrows).toEqual([0])
      expect(viewer().arrowsOff).toBeNull()
      // Closed: nothing open.
      fireEvent.click(
        within(screen.getByRole('region', { name: 'Folder 1 details' })).getByRole('button', {
          name: 'Close',
        }),
      )
      expect(viewer().arrows).toEqual([])
      chooseView('Directions')
      expect(viewer().arrows).toEqual([0, 1])
      expect(viewer().arrowsOff).toBeNull()
      openFolder()
      expect(viewer().arrows).toEqual([0])
      fireEvent.pointerEnter(row)
      expect(viewer().arrows).toEqual([0, 1])
      fireEvent.pointerLeave(row)
      fireEvent.keyDown(window, { key: 'Escape' })
      chooseView('Selected')
      expect(viewer().arrows).toEqual([])
    })

    it('draws a selected feature’s way under Selected with nothing open, Arrows offered for it (D-88)', async () => {
      await openPage({ count: 3, paintDefaults: true })
      expect(viewShown()).toBe('Selected')
      expect(viewer().arrows).toEqual([])
      expect(viewer().arrowsOff).toBe(NO_ARROWS)
      // The slot, read from +X: its way alone.
      await clickPart(pick(4))
      expect(featureHeading(/^Open pocket/)).toBeInTheDocument()
      expect(viewer().arrows).toEqual([1])
      expect(viewer().arrowsOff).toBeNull()
      // Put down: nothing to draw again.
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(viewer().arrows).toEqual([])
      expect(viewer().arrowsOff).toBe(NO_ARROWS)
      // Picking a Z axis draws its own pick whatever Arrows says: it is left as it is.
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      expect(viewer().arrowsOff).toBeNull()
    })

    it('keeps Arrows greyed for a selected feature cut from a way with no arrow (D-88)', async () => {
      stub.model = {
        ...MODEL,
        features: MODEL.features.map((feature) =>
          feature.tag === 'slot'
            ? { ...feature, machiningDirection: { x: 0, y: 1, z: 0 } }
            : feature,
        ),
      }
      await openPage({ count: 3, paintDefaults: true })
      // The slot, now read from +Y, which is none of the part's directions.
      await clickPart(pick(4))
      expect(featureHeading(/^Open pocket/)).toBeInTheDocument()
      expect(viewer().arrows).toEqual([])
      expect(viewer().arrowsOff).toBe(NO_ARROWS)
    })

    it('stays off through Auto plan, its pins there once direction colours are pressed', async () => {
      await openPage({
        mountAt: 'setup',
        plan: PLAN_WITH_SIDE,
        count: 2,
        draft: { ...draftOf(), ...planOfFolders([]) },
        paintDefaults: true,
      })
      fireEvent.click(autoButton('Auto plan'))
      // Nothing is written over the part in Plan Part (D-45).
      expect(messages()).toBe('')
      expect(directions().pressed).toBe(false)
      expect(painted()).toEqual([])
      act(() => directions().onClick())
      expect([...pinnedRegions()].sort((a, b) => a - b)).toEqual([1, 4, 6])
    })

    it('stays off through Auto folders', async () => {
      await openPage({
        mountAt: 'setup',
        plan: PLAN_WITH_SIDE,
        count: 2,
        draft: { ...draftOf(), ...planOfFolders([]) },
        paintDefaults: true,
      })
      fireEvent.click(autoButton('Auto setups'))
      // Nothing is written over the part in Plan Part (D-45).
      expect(messages()).toBe('')
      expect(directions().pressed).toBe(false)
    })

    it('opens Review Plan on Selected, bare; DFM chosen, the flags and Not machined red, with the setups bare', async () => {
      await openPage({ stage: 'review', estimate: FLAGGED, paintDefaults: true })
      // Shown unasked, DFM's flags confused people who didn't know what they were (D-75).
      await waitFor(() => expect(dfmToggle()).toBeDefined())
      expect(viewShown()).toBe('Selected')
      expect(viewer().regionHighlights).toEqual([])
      expect(dfmPaintOn('planned')).toEqual([])
      chooseView('Rules')
      expect(directions().pressed).toBe(false)
      expect(dfmPaintOn('planned')).toContain(paintColor('yellow'))
      expect(painted()).toEqual([])
      expect(red()).toEqual([2, 3, 4, 5])
    })

    it('has the DFM button for what is not machined alone, off as it opens', async () => {
      await openPage({ stage: 'review', estimate: ESTIMATE, paintDefaults: true })
      await waitFor(() => expect(partDetails()).toBeInTheDocument())
      expect(dfmToggle()?.pressed).toBe(false)
      expect(red()).toEqual([])
      act(() => dfmToggle()!.onClick())
      expect(red()).toEqual([2, 3, 4, 5])
      act(() => dfmToggle()!.onClick())
      expect(red()).toEqual([])
    })

    it('offers Not Machined with nothing left, and DFM paints nothing with nothing flagged', async () => {
      await openPage({
        stage: 'review',
        plan: PLAN_OF_ALL,
        draft: { ...draftOf(), done: [5], doneKernel: 'k1' },
        count: 0,
        estimate: ESTIMATE,
        paintDefaults: true,
      })
      await waitFor(() => expect(partDetails()).toBeInTheDocument())
      expect(viewShown()).toBe('Selected')
      // Every view offered, always (D-66): Not Machined, with nothing left, shows the part bare.
      expect(viewItem('Not Machined')).not.toBeNull()
      expect(viewer().regionHighlights).toEqual([])
      chooseView('Not Machined')
      expect(viewShown()).toBe('Not Machined')
      expect(viewer().isolateRegions).toBeUndefined()
      expect(red()).toEqual([])
      chooseView('Rules')
      expect(viewer().regionHighlights).toEqual([])
      act(() => directionsButton()!.onClick())
      expect(paintOf(1)).toEqual({ region: 1, color: 1, weight: 0.85 })
    })

    it('shows no view toggle in Review Plan until the part’s report is read: nothing left is not yet known (D-66)', async () => {
      stub.noModel = true
      stub.plan = PLAN
      stub.server = draftOf()
      stub.estimate = ESTIMATE
      render(page(false, { ...PART, stage: 'review' }))
      // The results are read: Toolpath's setups are listed, what is left not yet counted.
      await waitFor(() =>
        expect(
          within(resultsTree()!).getByRole('button', { name: 'Folder 1' }),
        ).toBeInTheDocument(),
      )
      expect(listButton()).toHaveAttribute('aria-label', 'Not machined by Toolpath')
      expect(viewToggle()).toBeNull()
      expect(viewer().isolateRegions).toBeUndefined()
    })

    it('paints by one view at a time, never two', async () => {
      await openPage({
        stage: 'review',
        plan: PLAN_WITH_POCKET,
        draft: { ...draftOf(), done: [6], doneKernel: 'k1' },
        count: 2,
        estimate: FLAGGED,
        paintDefaults: true,
      })
      await chooseDfm()
      // Directions: the setups, every one, and what is ignored; neither flags nor red.
      chooseView('Directions')
      expect(viewShown()).toBe('Directions')
      expect(paintOf(1)?.color).toBe(1)
      expect(paintOf(2)?.color).toBe(1)
      expect(dfmPaintOn('planned')).toEqual([])
      expect(red()).toEqual([])
      expect(paintOf(6)?.color).toBe(DONE_COLOR)
      // DFM: the flags and red, and nothing of the setups or what is ignored.
      chooseView('Rules')
      expect(painted()).toEqual([])
      expect(dfmPaintOn('planned')).toContain(paintColor('yellow'))
      expect(red()).toEqual([4, 5])
      expect(paintOf(6)).toBeUndefined()
      // Not Machined: the red faces alone, the rest of the part hidden.
      chooseView('Not Machined')
      expect(dfmPaintOn('planned')).toEqual([])
      expect(red()).toEqual([4, 5])
      expect(viewer().regionHighlights).toHaveLength(2)
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([4, 5])
      // Selected: bare.
      chooseView('Selected')
      expect(viewer().regionHighlights).toEqual([])
      expect(viewer().regionHatches).toEqual([])
      expect(dfmPaintOn('planned')).toEqual([])
      expect(viewer().isolateRegions).toBeUndefined()
    })

    it('keeps the view chosen as the list opens and closes, a row is selected or a setup opened (D-77)', async () => {
      await openPage({ stage: 'review', estimate: ESTIMATE, paintDefaults: true })
      await chooseDfm()
      fireEvent.click(listButton())
      expect(viewShown()).toBe('Rules')
      expect(viewer().isolateRegions).toBeUndefined()
      fireEvent.click(row(/^Pocket/))
      expect(viewShown()).toBe('Rules')
      fireEvent.click(listButton())
      expect(viewShown()).toBe('Rules')
      // A setup opened under DFM: DFM alone, the setup open.
      fireEvent.click(screen.getByRole('button', { name: 'Folder 1' }))
      expect(viewShown()).toBe('Rules')
      expect(paintOf(1)).toBeUndefined()
      expect(red()).toEqual([2, 3, 4, 5])
      expect(screen.getByRole('button', { name: 'Folder 1' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      chooseView('Directions')
      expect(paintOf(1)?.color).toBe(1)
      // A face selected on the part, and put down again.
      await clickPart(pick(4))
      expect(viewShown()).toBe('Directions')
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(viewShown()).toBe('Directions')
    })

    it('shows what Not Machined shows while the list is open under Selected, the view left as it was (D-66, D-77)', async () => {
      await openPage({ stage: 'review', estimate: ESTIMATE, paintDefaults: true })
      await waitFor(() => expect(partDetails()).toBeInTheDocument())
      expect(viewShown()).toBe('Selected')
      expect(viewer().isolateRegions).toBeUndefined()
      fireEvent.click(listButton())
      expect(viewShown()).toBe('Selected')
      expect(viewItem('Selected')).not.toBeNull()
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([2, 3, 4, 5])
      expect(red()).toEqual([2, 3, 4, 5])
      fireEvent.click(listButton())
      expect(viewShown()).toBe('Selected')
      expect(viewer().isolateRegions).toBeUndefined()
    })

    it('changes only the paint as a view is chosen: the list stays open', async () => {
      await openPage({ stage: 'review', estimate: ESTIMATE, paintDefaults: true })
      fireEvent.click(listButton())
      chooseView('Not Machined')
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([2, 3, 4, 5])
      chooseView('Directions')
      expect(viewShown()).toBe('Directions')
      expect(panel()).toBeInTheDocument()
      expect(viewer().isolateRegions).toBeUndefined()
      expect(paintOf(1)?.color).toBe(1)
    })

    it('shows what is selected beside the faces left under Not Machined', async () => {
      await openPage({ stage: 'review', estimate: ESTIMATE, paintDefaults: true })
      chooseView('Not Machined')
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([2, 3, 4, 5])
      // Machined in full, the feature selected from its tree row shows all the same, faces 1 and 6
      // (D-77). Hidden, they take no click on the part.
      fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Expand Folder 1' }))
      fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Face' }))
      expect(viewer().selection).toEqual(['planned'])
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
      fireEvent.keyDown(window, { key: 'Escape' })
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([2, 3, 4, 5])
    })

    it('shows a face no feature includes, selected, beside the faces left under Not Machined', async () => {
      // Face 5 ignored: nothing paints it red, so only its selection keeps it drawn.
      await openPage({
        stage: 'review',
        estimate: ESTIMATE,
        draft: { ...draftOf(), done: [5], doneKernel: 'k1' },
        count: 2,
        paintDefaults: true,
      })
      await clickPart(pick(5))
      expect(viewer().pickedRegions).toEqual([5])
      chooseView('Not Machined')
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([2, 3, 4, 5])
    })

    it('shows every feature a Show lit beside the faces left under Not Machined', async () => {
      // The slot is machined from +X, so only the Show keeps face 4 drawn; the planned face, the
      // feature selected, keeps 1 and 6.
      const outside = {
        ...ESTIMATE,
        dfm: {
          rulesKey: 'r',
          checkedAt: '2026-01-01',
          geometry: true,
          checked: { rules: 1, sets: 1 },
          flags: [
            {
              key: 'tool:T1',
              target: 'tool',
              label: 'T1',
              tags: ['planned', 'slot'],
              color: 'red',
              hits: [
                {
                  rule: { ...OUTSIDE_CRIB_RULE, setId: 's' },
                  metric: 'outsideCrib',
                  value: 1,
                  over: 1e8,
                  reasons: ['ClearanceAtSharpCorner'],
                },
              ],
            },
          ],
          stale: false,
        },
      } as unknown as EstimateStatePayload
      await openPage({
        stage: 'review',
        plan: PLAN_WITH_SIDE,
        count: 2,
        estimate: outside,
        paintDefaults: true,
      })
      openDfmRule()
      fireEvent.click(openedPartDetails().getByRole('button', { name: /^Tool T1 · / }))
      await waitFor(() => expect(viewer().selection).toEqual(['planned', 'slot']))
      chooseView('Not Machined')
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    })

    it('takes a click on a face Not Machined hides as a click off the part: nothing hidden is selected', async () => {
      await openPage({ stage: 'review', estimate: ESTIMATE, paintDefaults: true })
      chooseView('Not Machined')
      await clickPart(pick(2))
      expect(viewer().selection).toEqual(['c0ffee'])
      // Face 1 is machined, so hidden: the pocket is put down, and the planned face not selected.
      await clickPart(pick(1))
      expect(viewer().selection).toBeUndefined()
      expect(featurePrompt()).toBeInTheDocument()
      expect([...viewer().isolateRegions!].sort((a, b) => a - b)).toEqual([2, 3, 4, 5])
    })

    it('turns DFM on and off with the exploded part’s Rules switch, off to Selected (D-75)', async () => {
      await openPage({ stage: 'review', estimate: FLAGGED, paintDefaults: true })
      await waitFor(() => expect(viewer().explodeByRules?.on).toBe(false))
      chooseView('Directions')
      act(() => viewer().explodeByRules!.onToggle())
      expect(viewShown()).toBe('Rules')
      expect(viewer().explodeByRules!.on).toBe(true)
      act(() => viewer().explodeByRules!.onToggle())
      expect(viewShown()).toBe('Selected')
    })

    it('stays on Selected as a DFM flag is picked: picking never turns the view to DFM (D-75, D-77)', async () => {
      await openPage({ stage: 'review', estimate: FLAGGED, paintDefaults: true })
      await waitFor(() => expect(dfmToggle()).toBeDefined())
      openDfmRule()
      fireEvent.click(flagRow()!)
      expect(flagRow()).toHaveAttribute('aria-pressed', 'true')
      expect(viewer().selection).toEqual(['planned'])
      expect(viewShown()).toBe('Selected')
      expect(dfmPaintOn('planned')).toEqual([])
      expect(red()).toEqual([])
      expect(viewer().theme).toBeUndefined()
    })

    it('selects and hovers in blue under DFM alone (D-78)', async () => {
      await openPage({ stage: 'review', estimate: FLAGGED, paintDefaults: true })
      expect(viewer().theme).toBeUndefined()
      await chooseDfm()
      expect(viewer().theme).toEqual({ picked: 0x2563eb, highlight: 0x2563eb, hover: 0x93c5fd })
      chooseView('Directions')
      expect(viewer().theme).toBeUndefined()
    })

    it('paints a flag however it spells its tag, and not under Directions', async () => {
      await openPage({
        stage: 'review',
        plan: PLAN_WITH_POCKET,
        count: 2,
        estimate: flaggedOn('PLANNED'),
        paintDefaults: true,
      })
      await chooseDfm()
      expect(dfmPaintOn('PLANNED')).toContain(paintColor('yellow'))
      expect(paintOf(2)).toBeUndefined()
      fireEvent.click(screen.getByRole('button', { name: 'Folder 1' }))
      chooseView('Directions')
      expect(paintOf(2)?.color).toBe(1)
      expect(dfmPaintOn('PLANNED')).toEqual([])
    })

    it('paints the exploded plan as direction colours do, and its rules as the DFM view does', async () => {
      await openPage({
        stage: 'review',
        plan: PLAN_OF_FLOOR,
        estimate: {
          ...uncutOn('c0ffee'),
          artifactRun: { planId: 'plan-1', jobId: 'job-1' },
        },
        draft: { ...draftOf(), done: [5], doneKernel: 'k1' },
        count: 2,
        paintDefaults: true,
      })
      await chooseDfm()
      await waitFor(() => expect(viewer().explodePlan).not.toBeNull())
      // Rules: the pocket, only not machined, is a piece with no colour of its own; red is on the
      // faces nothing cuts, from the page's own paint.
      expect(viewer().explodeRuleTags).toEqual(['c0ffee'])
      expect(viewer().explodeRuleHighlights).toEqual([])
      expect(red()).toEqual([2, 4])
      // Plan: ignored slate, and no Not machined red, which is the DFM view's.
      expect(viewer().explodePlan!.regionHighlights).toEqual([
        { region: 5, color: DONE_COLOR, weight: 0.6 },
      ])
    })

    it('paints red only on the faces nothing cuts, where another feature cuts the rest', async () => {
      await openPage({
        stage: 'review',
        plan: PLAN_OF_FLOOR,
        estimate: uncutOn('c0ffee'),
        paintDefaults: true,
      })
      await chooseDfm()
      // The pocket's face 2 is left; the floor cuts its face 3.
      expect(red()).toEqual([2, 4, 5])
      expect(paintOf(3)).toBeUndefined()
      expect(dfmPaintOn('c0ffee')).toEqual([])
      // Nothing flags the cut face, so the open setup paints it under Directions.
      fireEvent.click(screen.getByRole('button', { name: 'Folder 1' }))
      chooseView('Directions')
      expect(paintOf(3)?.color).toBe(1)
    })

    it('paints a feature not machined that breaks a rule too in the rule’s colour, red on the faces left', async () => {
      await openPage({
        stage: 'review',
        plan: PLAN_OF_FLOOR,
        estimate: uncutOn('c0ffee', LD_HIT),
        paintDefaults: true,
      })
      await chooseDfm()
      expect(dfmPaintOn('c0ffee')).toEqual([paintColor('yellow')])
      expect(red()).toEqual([2, 4, 5])
      expect(paintOf(3)).toBeUndefined()
      // Under Directions, the floor's cut face is its setup's.
      fireEvent.click(screen.getByRole('button', { name: 'Folder 1' }))
      chooseView('Directions')
      expect(paintOf(3)?.color).toBe(1)
    })

    it('fades Not machined faces outside a picked flag’s feature, and lights its own', async () => {
      await openPage({ stage: 'review', estimate: uncutOn('c0ffee'), paintDefaults: true })
      await chooseDfm()
      expect(paintOf(2)?.weight).toBe(0.85)
      expect(paintOf(4)?.weight).toBe(0.85)
      await clickPart(pick(2))
      // A click on the part leaves the view (D-77): still DFM.
      expect(viewShown()).toBe('Rules')
      expect(paintOf(2)?.weight).toBe(0.85)
      expect(paintOf(4)?.weight).toBe(0.25)
      expect(paintOf(5)?.weight).toBe(0.25)
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(paintOf(4)?.weight).toBe(0.85)
    })

    it('hatches a shared face under direction colours alone', async () => {
      const plan = sharedFace()
      await openPage({ stage: 'review', plan, estimate: FLAGGED, paintDefaults: true })
      await chooseDfm()
      expect(viewer().regionHatches).toEqual([])
      act(() => directions().onClick())
      await waitFor(() => expect(viewer().regionHatches).toContainEqual({ region: 3, color: 2 }))
      act(() => dfmToggle()!.onClick())
      expect(viewer().regionHatches).toEqual([])
    })

    it('paints what lands after the page opened under the view chosen, and leaves it off where it was turned off', async () => {
      const everyFace = {
        stage: 'review' as PartStage,
        plan: PLAN_OF_ALL,
        draft: { ...draftOf(), done: [5], doneKernel: 'k1' },
        count: 0,
        paintDefaults: true,
      }
      await openPage({ ...everyFace, estimate: FLAGGED })
      await chooseDfm()
      // A recheck that finds nothing: no button and no flag paint, and the view waits.
      stub.estimate = ESTIMATE
      showPart({ ...shown.part, stockVersion: 2 })
      await waitFor(() => expect(dfmToggle()).toBeUndefined())
      expect(dfmPaintOn('planned')).toEqual([])
      // Flags found later paint at once.
      stub.estimate = FLAGGED
      showPart({ ...shown.part, stockVersion: 3 })
      await waitFor(() => expect(dfmPaintOn('planned')).toContain(paintColor('yellow')))
      expect(dfmToggle()?.pressed).toBe(true)
      // Turned off in this visit, a later check leaves it off.
      act(() => dfmToggle()!.onClick())
      stub.estimate = ESTIMATE
      showPart({ ...shown.part, stockVersion: 4 })
      await waitFor(() => expect(dfmToggle()).toBeUndefined())
      stub.estimate = FLAGGED
      showPart({ ...shown.part, stockVersion: 5 })
      await waitFor(() => expect(dfmToggle()?.pressed).toBe(false))
      expect(dfmPaintOn('planned')).toEqual([])
    })

    it('shows DFM as Selected in Plan Part and DFM again in Review Plan; Directions carries both ways', async () => {
      await openPage({ stage: 'review', estimate: FLAGGED, paintDefaults: true })
      await chooseDfm()
      atStage('setup')
      // Plan Part offers no DFM: the flags are Review Plan's.
      expect(viewShown()).toBe('Selected')
      expect(dfmToggle()).toBeUndefined()
      expect(dfmPaintOn('planned')).not.toContain(paintColor('yellow'))
      atStage('review')
      expect(viewShown()).toBe('Rules')
      expect(dfmPaintOn('planned')).toContain(paintColor('yellow'))
      chooseView('Directions')
      atStage('setup')
      expect(viewShown()).toBe('Directions')
      atStage('review')
      expect(viewShown()).toBe('Directions')
    })
  })

  it('paints ignored faces slate, a pin’s ignored face too; the pin keeps its other face', async () => {
    await openPage({ draft: { ...draftOf(['c0ffee']), done: [3, 5], doneKernel: 'k1' }, count: 2 })
    expect(paintOf(5)?.color).toBe(DONE_COLOR)
    expect(paintOf(3)?.color).toBe(DONE_COLOR)
    expect(paintOf(2)).toEqual({ region: 2, color: 1, weight: 0.85 })
    // Ignored outranks pinned, so the bar and the tray count the same regions.
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 2' })).toBeInTheDocument()
    expect(screen.getByText('2 regions ignored')).toBeInTheDocument()
  })
})

describe('a trimmed feature pinned in the Constraints view', () => {
  /** Toolpath's plan, with a feature trimmed from `from` on face 5, which no report feature has. */
  const trimmedFrom = (from: string): EnginePlan => ({
    ...PLAN,
    trimmedFeatures: [
      {
        featureTag: 'restT',
        featureType: 'face',
        machiningDirection: up,
        regionIdxs: [5],
        fromFeatureTag: from,
      },
    ],
  })
  /** Folder 1's row of the trimmed feature, the folder expanded. */
  const pinnedRow = (name: string) => {
    openFolder()
    const expand = screen.queryByRole('button', { name: 'Expand Folder 1' })
    if (expand) {
      fireEvent.click(expand)
    }
    return within(document.querySelector<HTMLElement>('[data-setup-row="f1"]')!).getByRole(
      'button',
      { name },
    )
  }

  it('owns its faces: painted as pinned, and not counted open', async () => {
    await openPage({ plan: trimmedFrom('c0ffee'), draft: draftOf(['restT']) })
    expect(paintOf(5)).toEqual({ region: 5, color: 1, weight: 0.85 })
    expect(paintOf(2)).toBeUndefined()
    expect(screen.getByText('1 pinned')).toBeInTheDocument()
    // Planned, the pocket and the slot are left open; face 5 is the trimmed feature's.
    expect(screen.getByText('3 left to Toolpath')).toBeInTheDocument()
    // No feature of the report's, the pin is made the folder's own, as the plan cut it.
    expect(pinnedRow('Custom feature')).toBeInTheDocument()
    // The page did it, not the person: its folder's row says so, and nothing over the part.
    const folderRow = document.querySelector<HTMLElement>('[data-setup-row="f1"]')!
    expect(folderRow.querySelector('[data-changed-note]')?.textContent).toBe(
      'A pin is now a custom feature, as the plan cut it',
    )
    expect(messages()).toBe('')
    // Undone like any edit, the mark goes with it.
    fireEvent.click(undoButton())
    expect(folderRow.querySelector('[data-changed-note]')).toBeNull()
  })

  it('takes the row’s mark away with Discard too', async () => {
    await openPage({ plan: trimmedFrom('c0ffee'), draft: draftOf(['restT']) })
    const folderRow = document.querySelector<HTMLElement>('[data-setup-row="f1"]')!
    await waitFor(() => expect(folderRow.querySelector('[data-changed-note]')).not.toBeNull())
    fireEvent.click(discardButton())
    expect(folderRow.querySelector('[data-changed-note]')).toBeNull()
  })

  it('is named by its own type where the report lacks the feature it was cut from', async () => {
    await openList({ stage: 'review', plan: trimmedFrom('gone'), count: 3 })
    expect(row(/^Face \(custom\)/)).toBeInTheDocument()
  })

  it('is no reading of its face in the Constraints view while it is pinned nowhere', async () => {
    await openPage({ plan: trimmedFrom('c0ffee') })
    await clickPart(pick(5))
    // The face is read as no feature's: the trimmed one is not the constraints' until pinned.
    expect(featureHeading(/^Region 5$/)).toBeInTheDocument()
    expect(within(featureSection()).getByText('Toolpath Decides')).toBeInTheDocument()
    expect(within(featureSection()).queryByText(/Pocket \(custom\)/)).toBeNull()
    expect(orangeRegions()).toEqual([5])
  })

  it('lights its own faces while one is under the pointer', async () => {
    await openPage({ plan: trimmedFrom('c0ffee'), draft: draftOf(['restT']) })
    act(() => viewer().onHoverFeature?.(pick(5)))
    expect(hoverLit()).toEqual([5])
    act(() => viewer().onHoverFeature?.(null))
    expect(hoverLit()).toEqual([])
    // In its folder, Adopt would stage its removal: the same faces light.
    openFolder()
    act(() => viewer().onHoverFeature?.(pick(5)))
    expect(hoverLit()).toEqual([5])
  })
})

describe('the part’s orientation', () => {
  it('holds the part as its first setup does while no folder is open', async () => {
    await openPage()
    expect(viewer().viewDirection).toEqual(up)
  })

  it('pins nothing on a double click, which only moves the centre of rotation', async () => {
    await openPage()
    act(() => viewer().onPickFeature?.(pick(2)))
    act(() => viewer().onPickFeature?.({ ...pick(2), doubled: true }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(messages()).not.toMatch(/pinned/)
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
  })
})

describe('Apply and Discard', () => {
  it('wait for an edit; Apply sends the whole plan with its version, and the quote reads the part again', async () => {
    await openPage()
    expectNothingHeld()
    await expectGreyed(discardButton(), 'No changes to apply')
    await expectGreyed(undoButton(), 'Nothing to undo')
    await expectGreyed(redoButton(), 'Nothing to redo')
    await pinPocket()
    expect(applyButton()).not.toBeDisabled()
    expect(discardButton()).not.toBeDisabled()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    await applyPlan()
    expect(stub.server).toMatchObject({ version: 2, changed: true })
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
    expect(stub.onChanged).toHaveBeenCalledTimes(1)
    // Nothing is written over the part in Plan Part (D-45).
    expect(messages()).toBe('')
    atStage('setup')
    expectNothingHeld()
    // Applied, the edits are still a step back.
    fireEvent.click(undoButton())
    expect(applyButton()).not.toBeDisabled()
  })

  it('keeps no note Plan Part hides to show in Review Plan later, and says nothing of an Apply (D-45)', async () => {
    await openPage()
    const deleteFolder = async () => {
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Actions for Folder 1' }))
      fireEvent.click(
        within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Delete setup' }),
      )
      await waitFor(() =>
        expect(screen.queryByRole('radio', { name: 'Make Folder 1 active' })).toBeNull(),
      )
    }
    await deleteFolder()
    fireEvent.click(undoButton())
    expect(screen.getByRole('radio', { name: 'Make Folder 1 active' })).toBeInTheDocument()
    fireEvent.click(reviewButton()!)
    await waitFor(() => expect(stub.move).toHaveBeenCalledWith('a1', 'review'))
    atStage('review')
    expect(screen.queryByText('Removed Folder 1.')).toBeNull()
    atStage('setup')
    await deleteFolder()
    await clickApply()
    // Applied, it is the page that moves on that says so: nothing is written of it.
    expect(screen.queryByText('Changes applied.')).toBeNull()
  })

  it('says Undone and Redone to screen readers, and the stage an Apply moved the part to', async () => {
    // Opened in Plan Part: opened in Review Plan and moved, it would say that move too.
    await openPage({ mountAt: 'setup' })
    await pinPocket()
    fireEvent.click(undoButton())
    await expectAnnounced('Undone')
    fireEvent.click(redoButton())
    await expectAnnounced('Redone')
    await clickApply()
    await expectAnnounced('Moved to Review Plan')
    expect(screen.queryByText('Changes applied.')).toBeNull()
  })

  /** Everything the live region says from here on, each batch as it is said. */
  const sayings = () => {
    const region = document.querySelector('[aria-live="polite"]')!
    const said: Array<string> = []
    const watch = new MutationObserver(() => {
      const text = region.textContent
      if (text !== '') {
        said.push(text)
      }
    })
    watch.observe(region, { childList: true, subtree: true, characterData: true })
    return { said, stop: () => watch.disconnect() }
  }
  /** Long enough for the live region's batch (300 ms) to be out. */
  const batchOut = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)))

  it('says an Apply’s move once, not again as the quote catches up', async () => {
    await openPage({ mountAt: 'setup' })
    await pinPocket()
    const { said, stop } = sayings()
    await clickApply()
    await batchOut()
    atStage('review')
    await batchOut()
    stop()
    expect(said).toEqual(['Moved to Review Plan'])
  })

  it('says no move where the Approve checklist was put away', async () => {
    await openPage({ stage: 'review', mountAt: 'review' })
    const { said, stop } = sayings()
    fireEvent.click(action('Approve Plan'))
    const checklist = await screen.findByRole('alertdialog')
    fireEvent.click(within(checklist).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(stub.onChanged).toHaveBeenCalled())
    await batchOut()
    stop()
    expect(stub.move).not.toHaveBeenCalled()
    expect(said).toEqual([])
  })

  it('says the move on to Estimate once the checklist is through', async () => {
    await openPage({ stage: 'review', mountAt: 'review' })
    fireEvent.click(action('Approve Plan'))
    const checklist = await screen.findByRole('alertdialog')
    fireEvent.click(within(checklist).getByRole('button', { name: /^Move on/ }))
    await waitFor(() => expect(stub.move).toHaveBeenCalledWith('a1', 'estimate'))
    await expectAnnounced('Moved to Estimate')
  })

  it('says no move where the estimate without times would unsend the quote and that was declined', async () => {
    stub.unsend = false
    stub.withoutTimes.mockRejectedValueOnce(new ApiError('Sent.', 409, { error: 'would_unsend' }))
    const pending = { ...PART, state: { kind: 'planning' }, plan: 'pending' } as PartSummary
    await openPage({ stage: 'review', mountAt: 'review', part: pending })
    const { said, stop } = sayings()
    fireEvent.click(action('Approve Plan'))
    // Toolpath still planning: no checklist of results to go through.
    await waitFor(() => expect(stub.withoutTimes).toHaveBeenCalledWith('p1', false))
    await waitFor(() => expect(stub.onChanged).toHaveBeenCalled())
    await batchOut()
    stop()
    expect(said).toEqual([])
  })

  it('keeps its keys while help is open — a tour step — but not while a dialog of its own is', async () => {
    await openPage()
    await pinPocket()
    // A tour step's popup: a dialog marked as help (`data-tip`), which leaves the keys to the page.
    const tip = document.createElement('div')
    tip.setAttribute('role', 'dialog')
    tip.setAttribute('data-tip', '')
    document.body.append(tip)
    try {
      fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true })
      expectNothingHeld()
      fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true })
      expect(discardButton()).not.toBeDisabled()
      // A dialog of its own has the keys: ⌘Z is nothing to the page while it is open.
      tip.removeAttribute('data-tip')
      fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true })
      expect(discardButton()).not.toBeDisabled()
    } finally {
      tip.remove()
    }
  })

  it('removes nothing on Delete pressed on help’s own buttons: a tour’s Next is not a row', async () => {
    await openPage()
    openFolder()
    await adoptAt(2)
    const tip = document.createElement('div')
    tip.setAttribute('role', 'dialog')
    tip.setAttribute('data-tip', '')
    const next = document.createElement('button')
    next.textContent = 'Next'
    tip.append(next)
    document.body.append(tip)
    try {
      next.focus()
      fireEvent.keyDown(next, { key: 'Backspace' })
      fireEvent.keyDown(next, { key: 'Delete' })
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(discardButton()).not.toBeDisabled()
    } finally {
      tip.remove()
    }
  })

  it('moves nothing on Discard', async () => {
    await openPage()
    await pinPocket()
    fireEvent.click(discardButton())
    expect(stub.onChanged).not.toHaveBeenCalled()
    expect(stub.move).not.toHaveBeenCalled()
    expect(resultsTree()).toBeNull()
  })

  it('sends one plan for two clicks on Apply', async () => {
    await openPage()
    await pinPocket()
    fireEvent.click(applyButton())
    fireEvent.click(applyButton())
    await waitFor(() => expect(stub.server!.version).toBe(2))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    // One save: the second click found one on its way.
    expect(stub.server!.version).toBe(2)
    expect(stub.onChanged).toHaveBeenCalledTimes(1)
  })

  it('Discard puts the plan back as applied, which Undo takes back', async () => {
    await openPage()
    await pinPocket()
    atStage('setup')
    expect(pinnedRegions()).toContain(2)
    fireEvent.click(discardButton())
    // Nothing is written over the part in Plan Part (D-45).
    expect(messages()).toBe('')
    expect(pinnedRegions()).not.toContain(2)
    expectNothingHeld()
    fireEvent.click(undoButton())
    expect(pinnedRegions()).toContain(2)
    expect(applyButton()).not.toBeDisabled()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
  })

  it('names a part alone that kept itself in Plan Part, until its state changes', async () => {
    const alone = {
      ...PART,
      shapeCount: 1,
      stockBodiesTaken: 0,
      countOverride: null,
    } as unknown as PartSummary
    stub.blocked = { partId: 'p1', message: 'Bracket: Toolpath let this part go.' }
    await openPage({ part: alone })
    await pinPocket()
    fireEvent.click(applyButton())
    await waitFor(() =>
      expect(messages()).toBe(
        'The assembly stays in Plan Part: Bracket: Toolpath let this part go.',
      ),
    )
    await waitFor(() => expect(reviewButton()).toBeInTheDocument())
    await expectGreyed(reviewButton()!, 'Bracket keeps the assembly in Plan Part')
    showPart({ ...alone, state: { kind: 'gone' } } as unknown as PartSummary)
    await waitFor(() => expect(messages()).not.toMatch(/stays in Plan Part/))
  })

  it('puts a move refused for the edits held behind it on Discard, as an edit does', async () => {
    await openPage()
    await pinPocket()
    atStage('review')
    fireEvent.click(action('Approve Plan'))
    await waitFor(() => expect(messages()).toBe('Apply or discard your plan changes first.'))
    atStage('setup')
    fireEvent.click(discardButton())
    expectNothingHeld()
    expect(messages()).toBe('')
  })

  it('keeps the edits, at the plan’s new version, when the plan changed elsewhere', async () => {
    await openPage()
    await pinPocket()
    // Applied from another tab since: the server is at version 3 with a face ignored.
    stub.refuse = new ApiError('The plan was changed since.', 409, { error: 'stale_plan' })
    stub.server = { ...draftOf(), version: 3, done: [5], doneKernel: 'k1' }
    atStage('setup')
    fireEvent.click(applyButton())
    // One sentence, as a message in the slot is.
    expect(
      await screen.findByText('Changed elsewhere: check your kept edits and apply again.'),
    ).toBeInTheDocument()
    // The draft held here is whole — the pin, and no face ignored — to be looked at against the
    // plan as it is now and applied again.
    atStage('setup')
    expect(paintOf(5)?.color).not.toBe(DONE_COLOR)
    expect(pinnedRegions()).toContain(2)
    expect(applyButton()).not.toBeDisabled()
    await applyPlan()
    expect(stub.server).toMatchObject({ version: 4, done: [] })
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
  })

  it('are greyed on a locked revision, saying so', async () => {
    await openPage({ locked: true })
    await expectGreyed(reviewButton()!, 'Read-only revision')
    await expectGreyed(discardButton(), 'Read-only revision')
  })

  it('keeps unapplied edits across a reload of the page, on the version they were made to', async () => {
    const shown = await openPage()
    await pinPocket()
    // Leaving flushes held edits; the hook tests cover the debounce's deadline and restart.
    shown.unmount()
    expect(readPlanEdits('p1')).toMatchObject({ version: 1 })
    expect(foldersOf(readPlanEdits('p1')?.intent)[0]?.features).toEqual(['c0ffee'])
    await openPage()
    expect(pinnedRegions()).toContain(2)
    expect(applyButton()).not.toBeDisabled()
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')
    // Nothing to undo: the edits come back whole, as the plan on screen.
    expect(undoButton()).toBeDisabled()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
  })

  it('lets kept edits go where the plan was applied since', async () => {
    const shown = await openPage()
    await pinPocket()
    shown.unmount()
    expect(readPlanEdits('p1')).toMatchObject({ version: 1 })
    expect(foldersOf(readPlanEdits('p1')?.intent)[0]?.features).toEqual(['c0ffee'])
    await openPage({ draft: { ...draftOf(), version: 2 } })
    expect(pinnedRegions()).not.toContain(2)
    expectNothingHeld()
  })

  it('reads the plan again as Toolpath’s run lands, keeping edits held here', async () => {
    const edited = { ...draftOf(), changed: true }
    await openPage({ plan: PLAN_WITH_SIDE, draft: edited, count: 2 })
    // Edited here meanwhile: the edits stay as the plan is read again at its new version.
    await pinPocket()
    stub.server = { ...edited, changed: false, version: 2 }
    showPart({ ...PART, planned: true, state: { kind: 'planning' } })
    showPart(PART)
    await waitFor(() => expect(applyButton()).not.toBeDisabled())
    chooseView('Directions')
    expect(pinnedRegions()).toContain(2)
    await applyPlan()
    expect(stub.server).toMatchObject({ version: 3 })
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
  })
})

describe('the open folder', () => {
  const openFolder = () =>
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))

  it('shows a 3 axis setup’s card: its machine and crib, workholding, process and side up, then Selection Mode', async () => {
    await openPage()
    openFolder()
    const card = within(folderCard()!)
    expect(card.getByText('Setup · no features')).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Machine' })).toHaveTextContent('No machine')
    expect(card.getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vise')
    expect(card.getByRole('radio', { name: '3 axis' })).toHaveAttribute('aria-checked', 'true')
    expect(card.getAllByRole('radio').map((each) => each.textContent)).toEqual(['3 axis', '3+2'])
    expect(card.getByText('Part side facing up')).toBeInTheDocument()
    // No helper lines under the fields.
    expect(card.queryByText(/supports\.$/)).toBeNull()
    expect(card.queryByText('The tool cuts straight down onto this side.')).toBeNull()
    expect(card.getByRole('button', { name: 'Adopt' })).toBeInTheDocument()
    await adoptAt(2)
    expect(within(folderCard()!).getByText('Setup · 1 feature')).toBeInTheDocument()
  })

  it('keeps the keys in the right column as a Confirm closes the card: on the prompt in its place (D-87)', async () => {
    await openPage()
    openFolder()
    await clickPart(pick(2))
    const confirm = footerButton('Confirm')
    confirm.focus()
    fireEvent.click(confirm)
    expect(folderCard()).toBeNull()
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(screen.getByRole('region', { name: 'Feature' })).getByRole('heading', {
          name: 'Feature',
        }),
      ),
    )
  })

  it('leaves the focus where it is as a Confirm closes the card, where the footer did not hold it (D-87)', async () => {
    await openPage()
    openFolder()
    await clickPart(pick(2))
    // A control that outlives the card.
    const row = within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' })
    row.focus()
    expect(document.activeElement).toBe(row)
    fireEvent.click(footerButton('Confirm'))
    expect(folderCard()).toBeNull()
    // The prompt is drawn, and the frame its focus would come in is past.
    await act(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        }),
    )
    expect(document.activeElement).toBe(row)
  })

  it('stages an Adopt click, pins it on Confirm, and on the server only on Apply (D-13)', async () => {
    await openPage()
    openFolder()
    expectNothingHeld()
    // Adopt is the default Selection Mode (D-42), its footer there and disabled (D-32).
    expect(screen.getByRole('button', { name: 'Adopt' })).toHaveAttribute('aria-pressed', 'true')
    expect(footerButton('Confirm')).toBeDisabled()
    await clickPart(pick(2))
    // Staged: listed and in the folder's colour, not orange (D-63), nothing changed yet.
    const adopt = within(screen.getByRole('group', { name: 'Adopt' }))
    expect(adopt.getByText(staged('add', 'Pocket'))).toBeInTheDocument()
    // Coming in: a + in the folder's colour, said as added; no "nothing selected" line beside it.
    const added = adopt.getByText(staged('add', 'Pocket')).closest('li')!
    expect(added).toHaveTextContent('Add: Pocket')
    expect(added.querySelector('svg')?.getAttribute('style')).toMatch(/color:/)
    expect(adopt.queryByText('No features selected yet.')).toBeNull()
    expect(orangeRegions()).toEqual([])
    expect(paintOf(2)).toEqual({ region: 2, color: 1, weight: 0.85 })
    // Not an edit to apply, but a move from the lanes waits for it (D-34).
    expect(stub.handle!.held).toBe('Confirm or Discard first.')
    expectNothingHeld()
    // Clicked again, it comes off the list.
    await clickPart(pick(2))
    expect(adopt.getByText('No features selected yet.')).toBeInTheDocument()
    await clickPart(pick(2))
    fireEvent.click(footerButton('Confirm'))
    // Confirm closes the folder (D-87).
    expect(folderCard()).toBeNull()
    expect(pinnedRegions()).toContain(2)
    expect(applyButton()).not.toBeDisabled()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    // Nothing is written over the part (D-45).
    expect(messages()).toBe('')
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
    // Applied, the part moved on to Review Plan and back; in Plan Part nothing is held, no folder
    // open: the part's details, as the page opens (D-28).
    expectNothingHeld()
    expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
    expect(partDetails()).toBeInTheDocument()
  })

  it('lists nothing of Toolpath’s: a face its plan cuts is open until pinned', async () => {
    await openPage()
    openFolder()
    // Toolpath's own placement is no row and no paint: open, left to Toolpath.
    expect(painted()).not.toContain(1)
    expect(paintOf(1)).toBeUndefined()
    await adoptAt(1)
    expect(pinnedRegions()).toContain(1)
  })

  it('shows a feature picked from the open folder’s list alone, the folder’s other work bare (D-64)', async () => {
    await openPage({ draft: draftOf(['c0ffee', 'planned']) })
    openFolder()
    chooseView('Selected')
    expect(paintOf(1)?.color).toBe(1)
    const expand = within(planTree()).queryByRole('button', { name: 'Expand Folder 1' })
    if (expand) {
      fireEvent.click(expand)
    }
    fireEvent.click(
      within(document.querySelector<HTMLElement>('[data-setup-row="f1"]')!).getByRole('button', {
        name: 'Pocket',
      }),
    )
    expect(orangeRegions()).toEqual([2, 3])
    expect(paintOf(1)).toBeUndefined()
    // Alone means no D-70 gray either; under Directions, still picked, the gray is back in full.
    expect(paintOf(5)).toBeUndefined()
    chooseView('Directions')
    expect(orangeRegions()).toEqual([2, 3])
    expect(paintOf(5)?.color).toBe(OTHER_FOLDER_COLOR)
  })

  it('selects a pinned feature from its tree row, nothing edited; Adopt takes it out on Confirm, which Undo puts back (D-2)', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    openFolder()
    chooseView('Selected')
    const expand = screen.queryByRole('button', { name: 'Expand Folder 1' })
    if (expand) {
      fireEvent.click(expand)
    }
    fireEvent.click(
      within(document.querySelector<HTMLElement>('[data-setup-row="f1"]')!).getByRole('button', {
        name: 'Pocket',
      }),
    )
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    expect(within(featureSection()).getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
    // Picked from the list, it shows alone, in orange, under Selected (D-64).
    expect(orangeRegions()).toEqual([2, 3])
    expect(
      (viewer().regionHighlights ?? []).map((each) => each.region).sort((a, b) => a - b),
    ).toEqual([2, 3])
    expectNothingHeld()
    expect(undoButton()).toBeDisabled()
    // Back at the folder, Adopt on the pocket it holds stages its removal: bare, no hatch (D-63).
    fireEvent.click(within(featureSection()).getByRole('button', { name: '‹ Folder 1' }))
    await clickPart(pick(2))
    const adopt = within(screen.getByRole('group', { name: 'Adopt' }))
    expect(adopt.getByText(staged('remove', 'Pocket'))).toBeInTheDocument()
    // Going: a muted −, in no folder's colour, said as removed.
    const removed = adopt.getByText(staged('remove', 'Pocket')).closest('li')!
    expect(removed).toHaveTextContent('Remove: Pocket')
    expect(removed.querySelector('svg')?.getAttribute('style')).toBeNull()
    expect(removed.querySelector('svg')?.getAttribute('class')).toContain('text-gray-400')
    expect(paintOf(2)).toBeUndefined()
    expect(paintOf(3)).toBeUndefined()
    expect(hatchedOrange()).toEqual([])
    expectNothingHeld()
    fireEvent.click(footerButton('Confirm'))
    // Confirm closes the card; opened again to see its pins.
    expect(folderCard()).toBeNull()
    openFolder()
    expect(pinnedRegions()).not.toContain(2)
    expect(applyButton()).not.toBeDisabled()
    fireEvent.click(undoButton())
    expect(pinnedRegions()).toEqual(expect.arrayContaining([2, 3]))
    expectNothingHeld()
  })

  it('removes the open folder on Delete, with what it held, both for Apply', async () => {
    await openPage()
    openFolder()
    await adoptAt(2)
    fireEvent.keyDown(window, { key: 'Delete' })
    const ask = await screen.findByRole('alertdialog')
    expect(within(ask).getByText('Remove Folder 1?')).toBeInTheDocument()
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.queryByRole('radio', { name: 'Make Folder 1 active' })).toBeNull()
    expect(foldersOf(stub.server).some((setup) => setup.id === 'f1')).toBe(true)
    await applyPlan()
    expect(foldersOf(stub.server)).toEqual([])
  })

  it('keeps main’s folder row menu, Delete folder last, under the leave rule (D-34)', async () => {
    await openPage()
    openFolder()
    await adoptAt(2)
    const menu = async () => {
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Actions for Folder 1' }))
      return within(await screen.findByRole('menu'))
    }
    // Main's items stay beside Delete folder: whether they go is an open question (D-46).
    expect((await menu()).getAllByRole('menuitem').map((each) => each.textContent)).toEqual([
      'Machine earlier',
      'Machine later',
      'Rename',
      'Delete setup',
    ])
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    // Something staged: Delete folder waits (D-34).
    await clickPart(pick(1))
    fireEvent.click((await menu()).getByRole('menuitem', { name: 'Delete setup' }))
    expect(screen.getByRole('radio', { name: 'Make Folder 1 active' })).toBeInTheDocument()
    expect(screen.getByText('Confirm or Discard first.')).toBeInTheDocument()
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Folder 1 details' })).getByRole('button', {
        name: 'Discard',
      }),
    )
    fireEvent.click((await menu()).getByRole('menuitem', { name: 'Delete setup' }))
    await waitFor(() =>
      expect(screen.queryByRole('radio', { name: 'Make Folder 1 active' })).toBeNull(),
    )
    await applyPlan()
    expect(foldersOf(stub.server)).toEqual([])
  })

  it('takes nothing out on a right click with a plan that can’t change: clicks only select', async () => {
    await openPage({ locked: true, draft: draftOf(['c0ffee']) })
    openFolder()
    // Locked, the folder card is its folded line only: no Selection Mode, no footer.
    expect(folderCard()).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Selection mode' })).toBeNull()
    await clickPart(rightPick(2))
    expect(within(folderCard()!).queryByRole('button', { name: 'Confirm' })).toBeNull()
    await clickPart(pick(2))
    expect(pinnedRegions()).toContain(2)
    // The click selects: the feature box, read-only, over the folder, with a way back.
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    expect(within(featureSection()).getByText(LOCKED)).toBeInTheDocument()
    expect(within(featureSection()).queryByRole('button', { name: /^Pin to/ })).toBeNull()
    expect(within(featureSection()).queryByRole('button', { name: /^Edit in/ })).toBeNull()
    fireEvent.click(within(featureSection()).getByRole('button', { name: '‹ Folder 1' }))
    expect(folderCard()).toBeInTheDocument()
  })

  it('pins an ignored feature, saying first its regions stop being ignored: one step, which Undo takes back', async () => {
    await openPage({ draft: { ...draftOf(), done: [2, 3, 5], doneKernel: 'k1' }, count: 1 })
    openFolder()
    chooseView('Directions')
    expect(paintOf(2)?.color).toBe(DONE_COLOR)
    await clickPart(pick(2))
    // Said before Confirm (D-41).
    expect(
      within(screen.getByRole('group', { name: 'Adopt' })).getByText(
        '2 regions stop being ignored',
      ),
    ).toBeInTheDocument()
    fireEvent.click(footerButton('Confirm'))
    expect(pinnedRegions()).toContain(2)
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 1' })).toBeInTheDocument()
    fireEvent.click(undoButton())
    expect(paintOf(2)?.color).toBe(DONE_COLOR)
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 3' })).toBeInTheDocument()
    fireEvent.click(redoButton())
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
    expect(stub.server).toMatchObject({ done: [5], doneKernel: 'k1' })
  })

  it('puts the plan back on Discard, which Undo takes back', async () => {
    await openPage()
    openFolder()
    await adoptAt(2)
    fireEvent.click(discardButton())
    // Nothing is written over the part in Plan Part (D-45).
    expect(messages()).toBe('')
    expect(pinnedRegions()).not.toContain(2)
    expectNothingHeld()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    fireEvent.click(undoButton())
    expect(pinnedRegions()).toContain(2)
    expect(applyButton()).not.toBeDisabled()
  })

  it('is left freely with pins made, which stay held for Apply', async () => {
    await openPage()
    openFolder()
    await adoptAt(2)
    // Opened again after its Confirm, nothing selected: Escape leaves the folder.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
    chooseView('Directions')
    expect(pinnedRegions()).toContain(2)
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
  })

  it('offers Apply for a folder’s hold changed, which Undo takes back', async () => {
    await openPage()
    openFolder()
    fireEvent.click(screen.getByRole('radio', { name: '3+2' }))
    expect(screen.getByRole('radio', { name: '3+2' })).toHaveAttribute('aria-checked', 'true')
    expect(applyButton()).not.toBeDisabled()
    fireEvent.click(undoButton())
    expect(screen.getByRole('radio', { name: '3 axis' })).toHaveAttribute('aria-checked', 'true')
    expectNothingHeld()
  })

  it('bounces the arrow of the folder the pointer is on in the tree, drawing it while it is', async () => {
    const twoFolders = {
      ...draftOf(),
      ...planOfFolders([
        ...foldersOf(draftOf()),
        { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
      ]),
    }
    await openPage({ draft: twoFolders })
    openFolder()
    // Folder 1 open: only its arrow, up's, is drawn.
    expect(viewer().arrows).toEqual([0])
    const row = document.querySelector<HTMLElement>('[data-folder-row="f2"]')!
    fireEvent.pointerEnter(row)
    // Side is the part's second direction: drawn while pointed at, and bouncing.
    expect(viewer().bouncingArrow).toBe(1)
    expect(viewer().arrows).toEqual([0, 1])
    fireEvent.pointerLeave(row)
    expect(viewer().bouncingArrow).toBeNull()
    expect(viewer().arrows).toEqual([0])
  })

  it('turns the part to face another folder opened, leaving the camera where it is', async () => {
    const twoFolders = {
      ...draftOf(),
      ...planOfFolders([
        ...foldersOf(draftOf()),
        { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
      ]),
    }
    await openPage({ draft: twoFolders })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    expect(screen.getByRole('region', { name: 'Folder 2 details' })).toBeInTheDocument()
    // Its direction up: the part turned so it is Z.
    expect(viewer().viewDirection).toEqual(side)
    // No camera reset asked for.
    expect(viewer().refocus ?? 0).toBe(0)
  })

  it('moves to another folder with edits held, which Apply then sends', async () => {
    const twoFolders = {
      ...draftOf(),
      ...planOfFolders([
        ...foldersOf(draftOf()),
        { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
      ]),
    }
    await openPage({ draft: twoFolders })
    openFolder()
    await adoptAt(2)
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'Folder 2 details' })).toBeInTheDocument()
    // The pin is still held — under Directions, gray, hatched in Folder 1’s colour, behind the
    // open folder; Selected shows Folder 2's own work alone, and gray where +X can't reach (D-70).
    chooseView('Selected')
    expect(paintOf(2)?.color).toBe(OTHER_FOLDER_COLOR)
    expect(hatched()).not.toContain(2)
    chooseView('Directions')
    expect(paintOf(2)?.color).toBe(OTHER_FOLDER_COLOR)
    expect(hatched()).toContain(2)
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
  })

  it('holds a move from the status control until Apply or Discard', async () => {
    await openPage()
    openFolder()
    await adoptAt(2)
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')
    fireEvent.click(discardButton())
    expect(stub.handle!.held).toBeNull()
  })

  it('takes what the open setup holds with Delete all setups, both for Apply', async () => {
    await openPage()
    openFolder()
    await adoptAt(2)
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Delete all setups/ }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete all' }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('radio', { name: 'Make Folder 1 active' })).toBeNull(),
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(foldersOf(stub.server)).toHaveLength(1)
    await applyPlan()
    expect(foldersOf(stub.server)).toEqual([])
  })

  it('opens the Not machined list over held edits without asking', async () => {
    await openPage()
    openFolder()
    await adoptAt(2)
    showList()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(panel()).toBeInTheDocument()
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')
    // The pin is still held, back in Constraints.
    atStage('setup')
    expect(pinnedRegions()).toContain(2)
  })

  describe('a drop that leaves the open folder', () => {
    const twoFolders = () => ({
      ...draftOf(),
      ...planOfFolders([
        ...foldersOf(draftOf()),
        { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
      ]),
    })
    /** Folder 1's row, then Folder 2's, down the window: the tree is dragged in these. */
    const BANDS = { f1: 0, f2: 100 }
    const folderRow = (name: string) =>
      screen.getAllByRole('button', { name }).find((each) => each.hasAttribute('data-tree-row'))!
    /** Carry Folder 2 up above Folder 1, which sorts it first. */
    const dragFolder2First = async () => {
      const layout = layOutRows(BANDS, 'f2')
      try {
        await dragTo(folderRow('Folder 2'), 115, { y: 10 })
      } finally {
        layout.mockRestore()
      }
    }

    it('makes the drop beside what the folder held, both for Apply', async () => {
      const saved = twoFolders()
      await openPage({ draft: saved })
      openFolder()
      await adoptAt(2)
      await dragFolder2First()
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(screen.getByRole('region', { name: 'Folder 2 details' })).toBeInTheDocument()
      expect(foldersOf(stub.server)).toEqual(foldersOf(saved))
      await applyPlan()
      expect(foldersOf(stub.server)).toEqual([
        { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
        { id: 'f1', name: 'Folder 1', direction: up, features: ['c0ffee'], groups: [] },
      ])
    })
  })

  describe('a drag of rows picked together', () => {
    const treeButton = (name: string) =>
      within(planTree())
        .getAllByRole('button', { name })
        .find((each) => each.hasAttribute('data-tree-row'))!
    const pickRows = (...names: Array<string>) =>
      names.forEach((name) => fireEvent.click(treeButton(name), { metaKey: true }))
    const drag = async (bands: Record<string, number>, from: string, startY: number, y: number) => {
      const layout = layOutRows(bands, from)
      try {
        await dragTo(treeButton(from), startY, { y })
      } finally {
        layout.mockRestore()
      }
    }
    /** The setups' rows, in order: the job's row above them left out. */
    const folderOrder = () =>
      [...planTree().querySelectorAll('[data-folder-row]')]
        .map((row) => row.getAttribute('data-folder-row'))
        .filter((id) => id !== 'job-1')

    it('carries every folder picked, in order, as one step Undo takes back', async () => {
      const back = { x: 0, y: 1, z: 0 }
      await openPage({
        draft: {
          ...draftOf(),
          ...planOfFolders([
            ...foldersOf(draftOf()),
            { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
            { id: 'f3', name: 'Folder 3', direction: back, features: [], groups: [] },
          ]),
        },
      })
      pickRows('Folder 2', 'Folder 3')
      // Folder 3 carried up above Folder 1: Folder 2 goes too, ahead of it as it was.
      await drag({ f1: 0, f2: 100, f3: 200 }, 'Folder 3', 215, 10)
      expect(folderOrder()).toEqual(['f2', 'f3', 'f1'])
      fireEvent.click(undoButton())
      expect(folderOrder()).toEqual(['f1', 'f2', 'f3'])
    })

    it('picks the folder open along with one Cmd-clicked after it, and carries both', async () => {
      const back = { x: 0, y: 1, z: 0 }
      await openPage({
        draft: {
          ...draftOf(),
          ...planOfFolders([
            ...foldersOf(draftOf()),
            { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
            { id: 'f3', name: 'Folder 3', direction: back, features: [], groups: [] },
          ]),
        },
      })
      // Folder 2 clicked open, then Folder 3 Cmd-clicked: both read chosen, and both go.
      fireEvent.click(treeButton('Folder 2'))
      pickRows('Folder 3')
      await drag({ f1: 0, f2: 100, f3: 200 }, 'Folder 3', 215, 10)
      expect(folderOrder()).toEqual(['f2', 'f3', 'f1'])
    })

    /** Folder A, 3+2 held +Z on the DMU tilting 90°, the slot tilted to the side; Folder B, as `b`. */
    const tiltedSlot = (b: Partial<DraftSetup>): PlanDraft => {
      stub.machines = [machine('dmu', 'DMU 50', ['3axis', '3+2'], 90)]
      const drawn = {
        ...draftOf(),
        ...planInAViseOf(
          [
            { id: 'g1', name: 'Folder A', direction: up, features: [] },
            { id: 'g2', name: 'Folder B', direction: up, features: [] },
          ],
          'dmu',
        ),
      }
      return {
        ...drawn,
        setups: [
          { ...drawn.setups[0]!, process: '3+2', features: [{ tag: 'slot', direction: side }] },
          { ...drawn.setups[1]!, ...b },
        ],
      }
    }
    /** The slot's row, in Folder A's frame, carried onto Folder B. */
    const dragSlot = async () => {
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 1' }))
      const name = 'Open pocket'
      pickRows(name)
      await drag({ g1: 100, [frameIdOf('g1', side)]: 130, g2: 200 }, name, 135, 215)
    }

    it('refuses a tilted feature dropped on a 3 axis setup', async () => {
      await openPage({ draft: tiltedSlot({ process: '3axis' }) })
      await dragSlot()
      expect(
        await screen.findByText('Folder B is 3 axis. Make it 3+2, or use a setup held that way.'),
      ).toBeInTheDocument()
      expect(stub.server?.setups[1]?.features).toEqual([])
      expect(undoButton()).toBeDisabled()
    })

    it('keeps a tilted feature’s direction dropped on another 3+2 setup', async () => {
      await openPage({ draft: tiltedSlot({ process: '3+2' }) })
      await dragSlot()
      await applyPlan()
      expect(stub.server?.setups.map((setup) => setup.features)).toEqual([
        [],
        [{ tag: 'slot', direction: side }],
      ])
    })

    it('carries every row picked into the folder it is dropped in', async () => {
      await openPage({
        draft: {
          ...draftOf(),
          ...planOfFolders([
            { id: 'g1', name: 'Folder A', direction: up, features: ['planned', 'c0ffee'] },
            { id: 'g2', name: 'Folder B', direction: up, features: [] },
          ]),
        },
      })
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder A' }))
      pickRows('Face', 'Pocket')
      await drag({ 'job-1': 0, g1: 100, g2: 200 }, 'Pocket', 105, 215)
      await applyPlan()
      const g2 = foldersOf(stub.server).find((setup) => setup.id === 'g2')
      expect([...(g2?.features ?? [])].sort()).toEqual(['c0ffee', 'planned'])
    })
  })

  it('keeps held edits when the plan locks, applying nothing until it unlocks', async () => {
    const { rerender } = await openPage()
    openFolder()
    await adoptAt(2)
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')
    rerender(page(true))
    expect(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' })).toHaveProperty(
      'checked',
      true,
    )
    expect(pinnedRegions()).toContain(2)
    expect(applyButton()).toBeDisabled()
    expect(discardButton()).toBeDisabled()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    // Locked, the held edits hold nothing up: there is no Apply for them to wait for.
    expect(stub.handle!.held).toBeNull()
    // Unlocked, the edits are as they were, and Apply with them.
    rerender(page(false))
    expect(pinnedRegions()).toContain(2)
    expect(applyButton()).not.toBeDisabled()
    expect(stub.handle!.held).toBe('Apply or discard your plan changes first.')
  })
})

describe('Auto folders and Auto plan', () => {
  const autoFolders = () => screen.queryByRole('button', { name: 'Auto setups' })
  const autoPlan = () => screen.queryByRole('button', { name: 'Auto plan' })

  it('are offered with Add folder at the foot of the list, folder or no folder; locked, the list says it has none', async () => {
    const empty = await openPage({
      mountAt: 'setup',
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    const foot = () => document.querySelector<HTMLElement>('[data-tour="plan-add"]')!
    // The foot offers the ways to add a setup, each once.
    for (const name of ['Auto setups', 'Auto plan', 'Add setup']) {
      expect(within(foot()).getByRole('button', { name })).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name })).toHaveLength(1)
    }
    fireEvent.click(within(foot()).getByRole('button', { name: 'Auto plan' }))
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 1 active' }),
    ).toBeInTheDocument()
    // Setups in place, Add setup stays where it was and Auto plan goes; undone, it is back.
    expect(within(foot()).getByRole('button', { name: 'Add setup' })).toBeInTheDocument()
    expect(within(foot()).queryByRole('button', { name: 'Auto plan' })).toBeNull()
    fireEvent.click(undoButton())
    expect(within(foot()).getByRole('button', { name: 'Auto plan' })).toBeInTheDocument()
    empty.unmount()
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
      locked: true,
    })
    // Nothing on a locked plan adds a setup.
    const offered = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-tour="plan-add"] button'),
    ).filter((button) => !button.disabled && button.getAttribute('aria-disabled') !== 'true')
    expect(offered).toEqual([])
  })

  it('states a folder facing each setup of Toolpath’s plan as one held edit, with no pins', async () => {
    await openPage({
      mountAt: 'setup',
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(autoFolders()).not.toBeDisabled()
    fireEvent.click(autoFolders()!)
    // Nothing is written over the part in Plan Part (D-45).
    expect(messages()).toBe('')
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 1 active' }),
    ).toBeInTheDocument()
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    expect(pinnedRegions()).toEqual([])
    expect(applyButton()).not.toBeDisabled()
    // The draft has setups now: no longer offered. Undo takes them back as one step.
    expect(autoFolders()).toBeNull()
    fireEvent.click(undoButton())
    expect(autoFolders()).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    fireEvent.click(redoButton())
    await applyPlan()
    expect(
      foldersOf(stub.server).map((setup) => [setup.name, setup.direction, setup.features]),
    ).toEqual([
      ['Setup 1', up, []],
      ['Setup 2', side, []],
    ])
  })

  it('is offered only with no setups, with a plan to read; locked, it is offered and off', async () => {
    const pinned = await openPage({ draft: draftOf(['planned']) })
    expect(autoFolders()).toBeNull()
    expect(autoPlan()).toBeNull()
    pinned.unmount()
    // A setup holding nothing yet is a setup still.
    const unpinned = await openPage()
    expect(autoFolders()).toBeNull()
    expect(autoPlan()).toBeNull()
    unpinned.unmount()
    const empty = { ...draftOf(), ...planOfFolders([]) }
    const none = await openPage({ plan: planOf([]), count: 4, draft: empty })
    expect(autoFolders()).toBeNull()
    expect(autoPlan()).toBeNull()
    none.unmount()
    await openPage({ locked: true, draft: empty })
    expect(autoFolders()).toBeDisabled()
    expect(autoPlan()).toBeDisabled()
  })

  it('is not offered where the plan in hand is not of the draft as saved', async () => {
    // Changed since Toolpath planned it.
    await openPage({ draft: { ...draftOf(), ...planOfFolders([]), changed: true } })
    expect(autoFolders()).toBeNull()
    expect(autoPlan()).toBeNull()
  })

  describe('after every setup is deleted as a held edit', () => {
    const crib = [{ kind: 'implicit' as const, id: 'Steel tools' }]
    /** The part's one setup as saved, on the Haas with the steel tools, planned with PLAN_WITH_SIDE. */
    const deleteAll = async () => {
      stub.machines = [machine('haas', 'Haas VF-2', ['3axis'])]
      stub.libraries = [library('Steel tools', ['P'])]
      const saved = draftOf(['planned'])
      await openPage({
        plan: PLAN_WITH_SIDE,
        count: 2,
        draft: {
          ...saved,
          setups: saved.setups.map((setup) => ({
            ...setup,
            machineProfileId: 'haas',
            toolCrib: crib,
          })),
        },
      })
      expect(autoFolders()).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: /Delete all setups/ }))
      fireEvent.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete all' }),
      )
      await waitFor(() => expect(applyButton()).not.toBeDisabled())
    }

    it('offers Auto setups and Auto plan, and Undo takes both away with the setups back', async () => {
      await deleteAll()
      expect(autoFolders()).toBeInTheDocument()
      expect(autoPlan()).toBeInTheDocument()
      fireEvent.click(undoButton())
      expect(
        within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }),
      ).toBeInTheDocument()
      expect(autoFolders()).toBeNull()
      expect(autoPlan()).toBeNull()
    })

    it('Auto setups states Toolpath’s setups on the saved setups’ machine and tool crib', async () => {
      await deleteAll()
      fireEvent.click(autoFolders()!)
      expect(
        within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
      ).toBeInTheDocument()
      expect(autoFolders()).toBeNull()
      await applyPlan()
      expect(
        stub.server?.setups.map((setup) => [
          setup.name,
          setup.direction,
          setup.machineProfileId,
          setup.toolCrib,
          tagsOf(setup),
        ]),
      ).toEqual([
        ['Setup 1', up, 'haas', crib, []],
        ['Setup 2', side, 'haas', crib, []],
      ])
    })

    it('Auto plan pins every feature where Toolpath planned it, as on a part never set up', async () => {
      await deleteAll()
      fireEvent.click(autoPlan()!)
      expect(autoPlan()).toBeNull()
      await applyPlan()
      expect(
        stub.server?.setups.map((setup) => [
          setup.direction,
          setup.machineProfileId,
          setup.toolCrib,
          tagsOf(setup),
        ]),
      ).toEqual([
        [up, 'haas', crib, ['planned']],
        [side, 'haas', crib, ['slot']],
      ])
    })

    it('brings the run of no setups in, landed, back in Plan Part; Discard offers both again', async () => {
      await deleteAll()
      await clickApply()
      // Applied: the plan in hand is the last run's, of the setups deleted.
      expect(stub.server?.setups).toEqual([])
      atStage('setup')
      expect(autoFolders()).toBeNull()
      expect(autoPlan()).toBeNull()
      // The run lands while the part is in Review Plan: its plan is of the draft as saved.
      atStage('review')
      stub.server = { ...stub.server!, changed: false }
      stub.plan = {
        ...planOf(PLAN_WITH_SIDE.setups.map(({ statedSetup: _, ...setup }) => setup)),
        jobId: 'job-2',
      }
      showPart({ ...PART, resultsVersion: 'job-2' })
      await waitFor(() => expect(resultsTree()).not.toBeNull())
      // Back in Plan Part, the plan looked at in Review Plan comes with it: Auto plan, held.
      atStage('setup')
      await waitFor(() =>
        expect(
          within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
        ).toBeInTheDocument(),
      )
      expect(autoPlan()).toBeNull()
      // Untouched, the way on is Review, not Apply; Discard takes it back.
      expect(reviewButton()).toBeInTheDocument()
      expect(applyShown()).toBeNull()
      // Discard puts the empty plan back, Auto setups and Auto plan offered.
      fireEvent.click(discardButton())
      await waitFor(() => expect(autoFolders()).toBeInTheDocument())
      expect(autoPlan()).toBeInTheDocument()
    })
  })

  it('brings the plan looked at in Review Plan back to Plan Part with no setups, held; Discard empties it', async () => {
    // Opened in Review Plan, then moved to Plan Part: Auto plan, as if pressed.
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    expect(autoPlan()).toBeNull()
    chooseView('Directions')
    expect([...pinnedRegions()].sort((a, b) => a - b)).toEqual([1, 4, 6])
    // Held, not applied: Discard puts the empty plan back.
    fireEvent.click(discardButton())
    await waitFor(() => expect(autoPlan()).toBeInTheDocument())
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    // Back to Review Plan and here again, nothing stated: it comes once more.
    atStage('review')
    atStage('setup')
    await waitFor(() => expect(autoPlan()).toBeNull())
  })

  it('drops the plan brought back from Review Plan, untouched, as the part moves back on: nothing applied', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    // A look alone holds nothing the part waits on: no Apply, Review offered.
    expect(stub.handle!.held).toBeNull()
    expect(applyShown()).toBeNull()
    expect(reviewButton()).toBeInTheDocument()
    const was = stub.server!.version
    await act(async () => {
      expect(await movePart(PART, 'review', { planPage: stub.handle })).toBeNull()
    })
    // Nothing saved: the move is the stage alone.
    expect(stub.server!.version).toBe(was)
    expect(stub.move).toHaveBeenCalledWith(PART.assemblyId, 'review')
    // Moved on, the look goes: the plan Toolpath makes meanwhile is the one brought back next.
    atStage('review')
    stub.plan = { ...planOf([{ ...PLAN_WITH_SIDE.setups[1]!, idx: 0 }]), jobId: 'job-2' }
    showPart({ ...PART, resultsVersion: 'job-2' })
    await waitFor(() => expect(resultsTree()).not.toBeNull())
    atStage('setup')
    await waitFor(() =>
      expect(
        within(planTree()).getByRole('radio', { name: 'Make Setup 1 active' }),
      ).toBeInTheDocument(),
    )
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 2 active' })).toBeNull()
  })

  it('keeps the plan brought back from Review Plan untouched through Undo and Redo', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    // Undone, nothing is held.
    fireEvent.click(undoButton())
    await waitFor(() => expect(autoPlan()).toBeInTheDocument())
    expectNothingHeld()
    // Redone, it is the look again: Review, not Apply, and nothing the move waits on.
    fireEvent.click(redoButton())
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    expect(applyShown()).toBeNull()
    expect(reviewButton()).toBeInTheDocument()
    expect(stub.handle!.held).toBeNull()
  })

  /** Toolpath's plan landing as `plan`, a new run's, and the part's plan read again for it. */
  const readAgainAs = async (plan: EnginePlan) => {
    // The plan's reads counted, each answered as the server has it.
    let reads = 0
    Object.defineProperty(stub, 'draftRead', {
      configurable: true,
      get: () => {
        reads += 1
        return null
      },
    })
    try {
      stub.plan = plan
      showPart({ ...PART, resultsVersion: plan.jobId ?? '' })
      await waitFor(() => expect(reads).toBeGreaterThan(0))
      await act(async () => undefined)
    } finally {
      Object.defineProperty(stub, 'draftRead', { configurable: true, writable: true, value: null })
    }
  }

  it('keeps the plan brought back from Review Plan untouched as the plan is read again: its times landing', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    // The run's times land while it is held: a new run's plan, which reads the plan again.
    await readAgainAs({ ...PLAN_WITH_SIDE, jobId: 'job-2' })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    expect(applyShown()).toBeNull()
    expect(reviewButton()).toBeInTheDocument()
    expect(stub.handle!.held).toBeNull()
  })

  it('keeps the plan brought back from Review Plan untouched as it follows a plan changed elsewhere', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    // Another tab chose a material: the plan read again, the draft's inputs follow it.
    stub.server = {
      ...stub.server!,
      version: stub.server!.version + 1,
      inputs: { ...stub.server!.inputs, materialId: 'm1' },
    }
    await readAgainAs({ ...PLAN_WITH_SIDE, jobId: 'job-2' })
    expect(stub.handle!.held).toBeNull()
    await act(async () => {
      expect(await movePart(PART, 'review', { planPage: stub.handle })).toBeNull()
    })
    // Nothing applied: the move is the stage alone.
    expect(stub.move).toHaveBeenCalledWith(PART.assemblyId, 'review')
  })

  it('takes the plan brought back from Review Plan out on Discard as if it never came: no Undo brings it back', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    fireEvent.click(discardButton())
    await waitFor(() => expect(autoPlan()).toBeInTheDocument())
    expectNothingHeld()
    // No step was left to undo: the look is not an edit Undo can bring back.
    expect(undoButton()).toBeDisabled()
    expect(redoButton()).toBeDisabled()
  })

  it('leaves no look for Undo to reach after two round trips to Review Plan: Undo twice holds nothing', async () => {
    // Review → Edit Plan: the first look.
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    // Review, untouched: dropped. Edit Plan again: the second look.
    atStage('review')
    atStage('setup')
    await waitFor(() =>
      expect(
        within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
      ).toBeInTheDocument(),
    )
    // Undo takes the second out; nothing is left before it.
    fireEvent.click(undoButton())
    await waitFor(() => expect(autoPlan()).toBeInTheDocument())
    expectNothingHeld()
    expect(undoButton()).toBeDisabled()
    fireEvent.click(undoButton())
    expectNothingHeld()
    expect(within(planTree()).queryByRole('radio', { name: /^Make Setup \d active$/ })).toBeNull()
    expect(stub.handle!.held).toBeNull()
    // Nothing to send: the move on is the stage alone, and nothing is kept for a reload.
    const was = stub.server!.version
    await act(async () => {
      expect(await movePart(PART, 'review', { planPage: stub.handle })).toBeNull()
    })
    expect(stub.server!.version).toBe(was)
    expect(stub.move).toHaveBeenCalledWith(PART.assemblyId, 'review')
    expect(localStorage.getItem(KEPT_EDITS)).toBeNull()
  })

  it('brings nothing back as the part moves on from Review Plan to Estimate: nothing held, nothing to undo', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
      stage: 'review',
    })
    // Auto plan's setups are minted their ids as it is made: none is, not even for a look the
    // move on would drop at once.
    const minted = vi.spyOn(crypto, 'randomUUID')
    atStage('estimate')
    await act(async () => undefined)
    expect(minted).not.toHaveBeenCalled()
    minted.mockRestore()
    expect(within(planTree()).queryByRole('radio', { name: /^Make Setup \d active$/ })).toBeNull()
    expect(undoButton()).toBeDisabled()
    expect(stub.handle!.held).toBeNull()
    // Nor back from there to Plan Part: only the move back from Review Plan brings it.
    atStage('setup')
    await waitFor(() => expect(autoPlan()).toBeInTheDocument())
    expectNothingHeld()
    expect(undoButton()).toBeDisabled()
  })

  it('keeps the plan brought back from Review Plan a look as the page unpins a feature whose geometry is invalid', async () => {
    let answer!: (read: { sheets: FeatureSheets }) => void
    stub.sheetsRead = new Promise((resolve) => {
      answer = resolve
    })
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    // The sheets land, flagging the slot the plan pinned: the page unpins it by itself.
    await act(async () =>
      answer({
        sheets: { slot: { invalidGeometry: true, unplannable: true } } as unknown as FeatureSheets,
      }),
    )
    await waitFor(() =>
      expect(document.querySelector('[data-changed-note]')?.textContent).toBe(
        'Open pocket unpinned: invalid geometry',
      ),
    )
    // Still a look: Review, not Apply, nothing held.
    expect(applyShown()).toBeNull()
    expect(reviewButton()).toBeInTheDocument()
    expect(stub.handle!.held).toBeNull()
    // One step with the look: Undo takes both out, and nothing is before it.
    fireEvent.click(undoButton())
    await waitFor(() => expect(autoPlan()).toBeInTheDocument())
    expectNothingHeld()
    expect(undoButton()).toBeDisabled()
    // Redo puts it back, still a look.
    fireEvent.click(redoButton())
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    expect(applyShown()).toBeNull()
    expect(stub.handle!.held).toBeNull()
    // The move on applies nothing.
    const was = stub.server!.version
    await act(async () => {
      expect(await movePart(PART, 'review', { planPage: stub.handle })).toBeNull()
    })
    expect(stub.server!.version).toBe(was)
  })

  it('brings no pin back to Plan Part on a feature whose geometry the sheets already flag invalid', async () => {
    stub.sheets = {
      slot: { invalidGeometry: true, unplannable: true },
    } as unknown as FeatureSheets
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 3,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    // Still a look, and the slot left open: once edited, Apply pins only the planned face.
    expect(applyShown()).toBeNull()
    await ignorePocket()
    await clickApply()
    expect(foldersOf(stub.server).flatMap((folder) => folder.features)).toEqual(['planned'])
  })

  it('says nothing at the pointer where the plan can’t be brought back from Review Plan', async () => {
    // Saved: +Z on a mill, +X on another machine, +Z on the mill again — three groups. Toolpath's
    // plan of the two +Z setups, stated again with every setup deleted, would join them on the
    // mill, which Auto plan refuses.
    const saved: PlanDraft = {
      ...draftOf(),
      setups: planOfFolders([
        { id: 's0', name: 'Setup 1', direction: up, features: [], groups: [] },
        { id: 's1', name: 'Setup 2', direction: side, features: [], groups: [] },
        { id: 's2', name: 'Setup 3', direction: up, features: [], groups: [] },
      ]).setups.map((setup, index) => ({
        ...setup,
        machineProfileId: index === 1 ? 'other' : 'mill',
        workholding: 'syntheticVise',
      })),
    }
    const twiceUp = planOf([
      { ...PLAN.setups[0]!, statedSetup: 0 },
      { ...PLAN_WITH_SIDE.setups[1]!, direction: up, statedSetup: 2 },
    ])
    const joined = /^Two of Toolpath’s setups would cut one direction/
    // Every setup deleted, held from before: they stop the plan coming back before Auto plan's
    // own refusal would be said.
    writePlanEdits(PART.id, { version: 1, intent: { ...saved, setups: [] } })
    await openPage({ plan: twiceUp, count: 2, draft: saved })
    await act(async () => undefined)
    // Nothing came, and nothing was said.
    expect(screen.queryByText(joined)).toBeNull()
    expect(within(planTree()).queryByRole('radio', { name: /^Make Setup \d active$/ })).toBeNull()
    expect(undoButton()).toBeDisabled()
    // Pressed, Auto plan says why.
    fireEvent.click(autoPlan()!)
    expect(screen.getByText(joined)).toBeInTheDocument()
  })

  it('brings no plan back over edits held from before: they come back as they were', async () => {
    // An ignored face kept in the browser from before.
    writePlanEdits(PART.id, {
      version: 1,
      intent: { ...draftOf(), ...planOfFolders([]), done: [5], doneKernel: 'k1' },
    })
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    // No setups came: Auto plan offered, the person's edits held, nothing made to undo.
    expect(within(planTree()).queryByRole('radio', { name: /^Make Setup \d active$/ })).toBeNull()
    expect(autoPlan()).toBeInTheDocument()
    expect(applyShown()).toBeInTheDocument()
    expect(stub.handle!.held).not.toBeNull()
    expect(undoButton()).toBeDisabled()
    await clickApply()
    expect(foldersOf(stub.server)).toEqual([])
    expect(stub.server!.done).toEqual([5])
  })

  it('lets the plan brought back from Review Plan go as the part’s material changes: Apply sends the material alone, nothing pinned', async () => {
    stub.libraries = [library('Default tools', ['N'], true)]
    stub.materials = [{ id: 'm1', name: '6061-T6', family: 'N' }] as Array<MaterialSummary>
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    showPartDetails()
    const details = within(partDetails()!)
    await userEvent.click(await details.findByRole('button', { name: 'Material' }))
    await userEvent.click(await screen.findByRole('option', { name: /^6061-T6/ }))
    // The look went first: no setups, the material held alone.
    await waitFor(() => expect(autoPlan()).toBeInTheDocument())
    expect(within(planTree()).queryByRole('radio', { name: /^Make Setup \d active$/ })).toBeNull()
    expect(applyShown()).toBeInTheDocument()
    // Undo takes the material back to the plan as saved, and there is nothing before it.
    fireEvent.click(undoButton())
    expectNothingHeld()
    expect(undoButton()).toBeDisabled()
    fireEvent.click(redoButton())
    await clickApply()
    expect(stub.server!.inputs).toMatchObject({ materialId: 'm1' })
    expect(foldersOf(stub.server)).toEqual([])
  })

  it('applies the plan brought back from Review Plan, once edited, with Toolpath may add setups as it was: off', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]), mayAddSetups: false },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    await ignorePocket()
    await clickApply()
    expect(foldersOf(stub.server).map((folder) => folder.direction)).toEqual([up, side])
    expect(stub.server!.mayAddSetups).toBe(false)
  })

  /**
   * The part's edits as kept for a reload, read raw: this file's feature tags aren't the Engine's,
   * so `readPlanEdits` lets a kept Auto plan go.
   */
  const KEPT_EDITS = `toolpath.planEdits.${PART.id}`

  it('keeps nothing of the plan brought back from Review Plan, untouched, for a reload as the page goes', async () => {
    const shown = await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    // Kept, a page opened again, or a move from the lanes, would take it for an edit to apply.
    shown.unmount()
    expect(localStorage.getItem(KEPT_EDITS)).toBeNull()
  })

  it('keeps the plan brought back from Review Plan for a reload once anything is edited after it', async () => {
    const shown = await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    await ignorePocket()
    shown.unmount()
    expect(localStorage.getItem(KEPT_EDITS)).not.toBeNull()
  })

  it('keeps the plan brought back from Review Plan, and what is staged, as a move waits on the staging', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    await clickPart(pick(5))
    const tray = () => within(screen.getByRole('region', { name: 'Ignore' }))
    expect(stub.handle!.held).toBe('Confirm or Discard first.')
    await act(async () => {
      await expect(movePart(PART, 'review', { planPage: stub.handle })).rejects.toThrow(
        'Confirm or Discard first.',
      )
    })
    expect(stub.move).not.toHaveBeenCalled()
    // Nothing thrown away: the plan and the face staged are both still there.
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    expect(
      tray()
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 5'])
  })

  it('applies the plan brought back from Review Plan once anything is edited after it', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    await ignorePocket()
    expect(stub.handle!.held).not.toBeNull()
    expect(applyShown()).toBeInTheDocument()
    const was = stub.server!.version
    await act(async () => {
      expect(await movePart(PART, 'review', { planPage: stub.handle })).toBeNull()
    })
    expect(stub.server!.version).toBe(was + 1)
    expect(stub.move).not.toHaveBeenCalled()
  })

  it('keeps the plan brought back from Review Plan the person’s once edited, the edit undone', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    await ignorePocket()
    fireEvent.click(undoButton())
    // The plan as it was brought back, but no look now: an edit was made after it.
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    expect(applyShown()).toBeInTheDocument()
    expect(stub.handle!.held).not.toBeNull()
  })

  it('brings no plan back to Plan Part on a locked revision', async () => {
    await openPage({
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
      locked: true,
    })
    expect(within(planTree()).queryByRole('radio', { name: /^Make Setup \d active$/ })).toBeNull()
    expect(autoPlan()).toBeDisabled()
  })

  it('Auto plan states the folders and pins every feature where Toolpath planned it, as one held edit', async () => {
    await openPage({
      mountAt: 'setup',
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    fireEvent.click(autoPlan()!)
    // Nothing is written over the part in Plan Part (D-45).
    expect(messages()).toBe('')
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    chooseView('Directions')
    expect([...pinnedRegions()].sort((a, b) => a - b)).toEqual([1, 4, 6])
    expect(autoPlan()).toBeNull()
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => [setup.direction, setup.features])).toEqual([
      [up, ['planned']],
      [side, ['slot']],
    ])
    expect(stub.server?.done).toEqual([])
  })

  it('Auto plan puts each setup on the part’s machine, held as Toolpath held it', async () => {
    // A plan of no setups: every setup is Toolpath's, planned on the part's own machine. Both cut
    // from +Z, the second on a vacuum table: two groups, so both are stated. The slot is read from
    // the side, so no frame from +Z takes it.
    const plan = planOf([
      { ...PLAN.setups[0]!, workholding: 'syntheticVise' },
      {
        ...PLAN.setups[0]!,
        idx: 1,
        workholding: 'vacuumTable',
        actions: [{ idx: 0, toolName: 'T2', featureTags: ['slot'] }],
      },
    ])
    const empty = { ...draftOf(), ...planOfFolders([]) }
    await openPage({
      mountAt: 'setup',
      plan,
      count: 2,
      part: {
        ...PART,
        assemblyDefaults: { machineProfileId: 'dmu', toolCrib: [], workholding: null },
      },
      draft: { ...empty, inputs: { ...empty.inputs, machineProfileId: 'haas' } },
    })
    fireEvent.click(autoPlan()!)
    await applyPlan()
    expect(
      stub.server?.setups.map((setup) => [
        setup.machineProfileId,
        setup.workholding,
        tagsOf(setup),
      ]),
    ).toEqual([
      ['haas', 'syntheticVise', ['planned']],
      ['haas', 'vacuumTable', []],
    ])
  })

  it('Auto plan leaves open a feature Toolpath’s plan names that the part does not have', async () => {
    // As on 701006286-…-019: the plan cuts a tag the part's report lacks, which nothing describes as
    // trimmed. Pinned, the checklist blocks the move on and Toolpath refuses the plan.
    const plan = planOf([
      {
        ...PLAN_WITH_SIDE.setups[0]!,
        actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'ghost'] }],
      },
      PLAN_WITH_SIDE.setups[1]!,
    ])
    await openPage({
      mountAt: 'setup',
      plan,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    fireEvent.click(autoPlan()!)
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => [setup.direction, setup.features])).toEqual([
      [up, ['planned']],
      [side, ['slot']],
    ])
  })

  it('is off until the part’s model is read, which the checklist needs to know what to leave out', async () => {
    stub.noModel = true
    stub.plan = PLAN_WITH_SIDE
    stub.server = { ...draftOf(), ...planOfFolders([]) }
    const first = { ...PART, stage: 'setup' } as PartSummary
    render(page(false, first))
    shown = { rerender: () => undefined, locked: false, part: first }
    await waitFor(() => expect(autoPlan()).toBeInTheDocument())
    expect(autoPlan()).toBeDisabled()
    expect(autoFolders()).toBeDisabled()
  })

  it('Auto folders keeps the ignores held (D-40)', async () => {
    const draft = { ...draftOf(), ...planOfFolders([]), done: [4, 5], doneKernel: 'k1' }
    await openPage({ mountAt: 'setup', plan: PLAN_WITH_SIDE, count: 1, draft })
    fireEvent.click(autoFolders()!)
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 2 active' }),
    ).toBeInTheDocument()
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 2' })).toBeInTheDocument()
    await applyPlan()
    expect(stub.server).toMatchObject({ done: [4, 5], doneKernel: 'k1' })
  })

  it('Auto plan lets go the ignored faces of what it pins, in the same step', async () => {
    const draft = { ...draftOf(), ...planOfFolders([]), done: [4, 5], doneKernel: 'k1' }
    await openPage({ mountAt: 'setup', plan: PLAN_WITH_SIDE, count: 1, draft })
    fireEvent.click(autoPlan()!)
    // Nothing is written over the part in Plan Part (D-45).
    expect(messages()).toBe('')
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 1' })).toBeInTheDocument()
    fireEvent.click(undoButton())
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 2' })).toBeInTheDocument()
    expect(autoPlan()).toBeInTheDocument()
  })
})

describe('the right column’s top box', () => {
  const header = (card: HTMLElement, name: RegExp) => within(card).getByRole('button', { name })

  it('shows one box at a time in Plan Part, each with the column’s height; Review Plan keeps its two (D-28, D-30)', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3, estimate: ESTIMATE })
    /** The right column's boxes, by name. */
    const boxes = () =>
      [
        ...screen.queryAllByRole('region', {
          name: /^(Feature|Ignore|Toolpath Decides|.+ details)$/,
        }),
        ...screen.queryAllByRole('complementary', { name: /details$/ }),
      ].map((each) => each.getAttribute('aria-label'))
    // As the page opens: the part's details alone.
    expect(boxes()).toEqual(['Bracket details'])
    // Its row pressed again, Inspect: the prompt alone.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Bracket' }))
    expect(boxes()).toEqual(['Feature'])
    expect(featurePrompt()).toBeInTheDocument()
    showPartDetails()
    expect(boxes()).toEqual(['Bracket details'])
    openFolder()
    expect(boxes()).toEqual(['Folder 1 details'])
    // Each box has the column's height, not its header's.
    expect(screen.getByRole('region', { name: 'Folder 1 details' }).parentElement).toHaveClass(
      'flex-1',
    )
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Pocket' }))
    expect(boxes()).toEqual(['Feature'])
    fireEvent.click(within(featureSection()).getByRole('button', { name: '‹ Folder 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(boxes()).toEqual(['Feature'])
    expect(featurePrompt()).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    expect(boxes()).toEqual(['Ignore'])
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Toolpath Decides, / }))
    expect(boxes()).toEqual(['Toolpath Decides'])
    // Review Plan keeps the part over the Feature section.
    atStage('review')
    expect(partDetails()).toBeInTheDocument()
    expect(featureSection()).toBeInTheDocument()
  })

  it('shows the part from its tree row; a feature clicked on the part replaces it, and it comes back as the feature goes down (D-28)', async () => {
    await openPage({ estimate: ESTIMATE })
    showPartDetails()
    expect(partDetails()).toBeInTheDocument()
    await clickPart(pick(2))
    expect(partDetails()).toBeNull()
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(partDetails()).toBeInTheDocument()
    // Its way back does the same.
    await clickPart(pick(2))
    fireEvent.click(within(featureSection()).getByRole('button', { name: '‹ Part' }))
    expect(partDetails()).toBeInTheDocument()
    expect(within(planTree()).getByRole('button', { name: 'Bracket' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('opens at once in Review Plan for its DFM flags, folds for a feature, and comes back as it goes down', async () => {
    await openPage({ stage: 'review', estimate: FLAGGED })
    const bar = () => header(partDetails()!, /^Bracket/)
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: /^\d+ · / })).toBeInTheDocument()
    await clickPart(pick(2))
    expect(bar()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /^\d+ · / })).toBeNull()
    expect(featureHeading(/^Pocket/)).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
  })

  it('folds for a feature with Review Plan’s Ignore open too, which only shows (D-65)', async () => {
    await openPage({
      stage: 'review',
      estimate: FLAGGED,
      draft: { ...draftOf(), done: [5], doneKernel: 'k1' },
      count: 2,
    })
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Ignore, 1' }))
    const bar = () => header(partDetails()!, /^Bracket/)
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
    await clickPart(pick(2))
    expect(bar()).toHaveAttribute('aria-expanded', 'false')
  })

  it('enters Review Plan on its flags, however the sections were left: the DFM flags open, stock and machine folded to a line', async () => {
    localStorage.setItem('toolpath.fold.summary.dfm', 'closed')
    localStorage.setItem('toolpath.fold.summary.stock', 'open')
    await openPage({ stage: 'review', estimate: FLAGGED })
    const section = (name: RegExp) => within(partDetails()!).getByRole('button', { name })
    expect(header(partDetails()!, /^Bracket/)).toHaveAttribute('aria-expanded', 'true')
    expect(section(/^Rules/)).toHaveAttribute('aria-expanded', 'true')
    // Its rules show as headings, folded: no flag's row until one is opened.
    expect(section(/^\d+ · /)).toHaveAttribute('aria-expanded', 'false')
    expect(within(partDetails()!).queryByRole('button', { name: 'Face' })).toBeNull()
    expect(section(/^Material & stock/)).toHaveAttribute('aria-expanded', 'false')
    // The machine and tools are each setup's: the part's card has none.
    expect(within(partDetails()!).queryByRole('button', { name: /^Machine & tools/ })).toBeNull()
    expect(
      within(featureSection()).getByText('Click the part or a row to see a feature'),
    ).toBeInTheDocument()
    // Opened by hand, then out and back: as it entered.
    fireEvent.click(section(/^Material & stock/))
    expect(section(/^Material & stock/)).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(section(/^\d+ · /))
    expect(section(/^\d+ · /)).toHaveAttribute('aria-expanded', 'true')
    atStage('setup')
    atStage('review')
    expect(section(/^Material & stock/)).toHaveAttribute('aria-expanded', 'false')
    expect(section(/^\d+ · /)).toHaveAttribute('aria-expanded', 'false')
    localStorage.clear()
  })

  it('counts what the flags say is not machined in the header while Toolpath has no plan to read', async () => {
    stub.plan = null
    stub.server = draftOf()
    stub.estimate = {
      ...FLAGGED,
      dfm: {
        ...FLAGGED.dfm!,
        flags: [{ ...FLAGGED.dfm!.flags[0]!, unmachined: true, color: 'red' }],
      },
    } as unknown as EstimateStatePayload
    render(page(false, { ...PART, stage: 'review' }))
    expect(
      await screen.findByRole('img', { name: '1 feature not machined by Toolpath' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /^Rules/ })).toBeNull()
  })

  it('keeps a rule open by hand while a feature is selected and put down', async () => {
    await openPage({ stage: 'review', estimate: FLAGGED })
    const rule = () => within(partDetails()!).getByRole('button', { name: /^\d+ · / })
    fireEvent.click(rule())
    expect(rule()).toHaveAttribute('aria-expanded', 'true')
    await clickPart(pick(2))
    expect(header(partDetails()!, /^Bracket/)).toHaveAttribute('aria-expanded', 'false')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(rule()).toHaveAttribute('aria-expanded', 'true')
  })

  it('leaves Plan Part’s sections as they were left: Review Plan’s entry does not touch them', async () => {
    localStorage.setItem('toolpath.fold.summary.stock', 'closed')
    await openPage({ estimate: ESTIMATE })
    showPartDetails()
    expect(
      await openedPartDetails().findByRole('button', { name: /^Material & stock/ }),
    ).toHaveAttribute('aria-expanded', 'false')
    expect(localStorage.getItem('toolpath.fold.summary.stock')).toBe('closed')
    atStage('review')
    fireEvent.click(within(partDetails()!).getByRole('button', { name: /^Material & stock/ }))
    expect(localStorage.getItem('toolpath.fold.summary.stock')).toBe('closed')
    localStorage.clear()
  })

  it('stays open for a flag picked from its list, and folds for the same feature clicked on the part once it is put down', async () => {
    await openPage({ stage: 'review', estimate: FLAGGED })
    const bar = () => header(partDetails()!, /^Bracket/)
    openDfmRule()
    fireEvent.click(flagRow()!)
    expect(viewer().selection).toEqual(['planned'])
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
    expect(featureHeading(/^Face/)).toBeInTheDocument()
    // Another way to it, with the list open: a different feature on the part folds it.
    await clickPart(pick(2))
    expect(bar()).toHaveAttribute('aria-expanded', 'false')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
    // The flag's own feature, picked and put down, then clicked on the part: it folds.
    fireEvent.click(flagRow()!)
    fireEvent.click(flagRow()!)
    expect(viewer().selection).toBeUndefined()
    await clickPart(pick(1))
    expect(viewer().selection).toEqual(['planned'])
    expect(bar()).toHaveAttribute('aria-expanded', 'false')
  })

  it('flags the DFM flags in Review Plan’s header, open or folded, and never in Plan Part', async () => {
    await openPage({ stage: 'review', estimate: FLAGGED })
    const dfmFlag = () => within(partDetails()!).queryByRole('img', { name: /^Rules/ })
    expect(dfmFlag()).toBeInTheDocument()
    await clickPart(pick(2))
    expect(header(partDetails()!, /^Bracket/)).toHaveAttribute('aria-expanded', 'false')
    expect(dfmFlag()).toBeInTheDocument()
    atStage('setup')
    showPartDetails()
    expect(partDetails()).toBeInTheDocument()
    expect(dfmFlag()).toBeNull()
  })

  it('flags the features not machined in Review Plan’s header, the count the tree’s, and not in Plan Part', async () => {
    await openPage({ stage: 'review', estimate: ESTIMATE })
    const flag = () =>
      within(partDetails()!).queryByRole('button', {
        name: /not machined by Toolpath\. Show the Not machined list$/,
      })
    expect(flag()).toHaveTextContent(listButton().getAttribute('aria-label')!.split(', ')[1]!)
    // Pressed, it opens the list.
    fireEvent.click(flag()!)
    expect(listButton()).toHaveAttribute('aria-pressed', 'true')
    atStage('setup')
    showPartDetails()
    expect(partDetails()).toBeInTheDocument()
    expect(flag()).toBeNull()
  })

  it('stays open as a setup opens in Review Plan, and stays folded once folded by hand', async () => {
    await openPage({ stage: 'review', estimate: ESTIMATE })
    const bar = () => header(partDetails()!, /^Bracket/)
    const row = screen.getByRole('button', { name: 'Folder 1' })
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-pressed', 'true')
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(bar())
    fireEvent.click(row)
    expect(bar()).toHaveAttribute('aria-expanded', 'false')
  })

  it('starts each view as the page opens as the part moves between them', async () => {
    await openPage({ estimate: ESTIMATE })
    // Left in Inspect.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Bracket' }))
    expect(partDetails()).toBeNull()
    atStage('review')
    const bar = () => header(partDetails()!, /^Bracket/)
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(bar())
    expect(bar()).toHaveAttribute('aria-expanded', 'false')
    // Plan Part opens on the part's details, whatever was open as it was left (D-28).
    atStage('setup')
    expect(partDetails()).toBeInTheDocument()
    atStage('review')
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
  })

  it('never folds the Not machined list, which is walked with the feature beside it', async () => {
    await openPage({ stage: 'review', estimate: ESTIMATE })
    fireEvent.click(listButton())
    await clickPart(pick(2))
    expect(partDetails()).toBeNull()
    expect(screen.getByRole('button', { name: /^Close Not machined/ })).toBeInTheDocument()
  })

  it('opens the part from its tree row in Review Plan too, folded by hand', async () => {
    await openPage({ stage: 'review', estimate: ESTIMATE })
    const bar = () => header(partDetails()!, /^Bracket/)
    fireEvent.click(bar())
    expect(bar()).toHaveAttribute('aria-expanded', 'false')
    const tree = resultsTree()!
    fireEvent.click(within(tree).getByRole('button', { name: 'Bracket' }))
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
  })

  it('keeps a flag out of the fold’s button: it has its own name, and a click on it folds nothing', async () => {
    await openPage({ stage: 'review', estimate: FLAGGED })
    const bar = () => header(partDetails()!, /^Bracket/)
    const flag = await within(partDetails()!).findByRole('img', { name: /^Rules/ })
    expect(within(bar()).queryByRole('img', { name: /^Rules/ })).toBeNull()
    expect(within(partDetails()!).queryByRole('button', { name: /^Bracket.*Rules/ })).toBeNull()
    fireEvent.click(flag)
    expect(bar()).toHaveAttribute('aria-expanded', 'true')
  })

  it('gives a folded box in Review Plan only its header’s room, and an open one its share (D-30)', async () => {
    await openPage({ stage: 'review', estimate: ESTIMATE })
    const box = () => partDetails()!.parentElement!
    expect(box()).not.toHaveClass('shrink-0')
    fireEvent.click(header(partDetails()!, /^Bracket/))
    expect(box()).toHaveClass('shrink-0')
  })

  it('raises the column’s narrowest for the Not machined list, and lets it back once closed', async () => {
    localStorage.removeItem('toolpath.panel.plan-right')
    await openPage({ stage: 'review', estimate: ESTIMATE })
    const width = () =>
      screen
        .getAllByRole('separator', { name: 'Resize width' })
        .map((handle) => handle.parentElement!)
        .find((column) => column.contains(featureSection()))!.style.width
    expect(width()).toBe('320px')
    fireEvent.click(listButton())
    expect(width()).toBe('400px')
    fireEvent.click(screen.getByRole('button', { name: /^Close Not machined/ }))
    expect(width()).toBe('320px')
  })

  it('opens the part at an input refused, and leaves it open once that is put right', async () => {
    await openPage()
    stub.refuse = new ApiError('That material is not in the library.', 422, { field: 'material' })
    await ignorePocket()
    expect(partDetails()).toBeNull()
    fireEvent.click(applyButton())
    expect(await screen.findByText('That material is not in the library.')).toBeInTheDocument()
    // Said at once in the page's messages, Apply pointing at it; nothing over the part.
    expect(messageAlerts().map((alert) => alert.textContent)).toEqual([
      'That material is not in the library.',
    ])
    expect(applyButton().getAttribute('aria-describedby')).toContain('plan-messages')
    await waitFor(() => expect(partDetails()).toBeInTheDocument())
    expect(within(planTree()).getByRole('button', { name: 'Bracket' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // Nothing held, the refusal goes; the part stays shown.
    fireEvent.click(undoButton())
    expect(screen.queryByText('That material is not in the library.')).toBeNull()
    expect(partDetails()).toBeInTheDocument()
  })

  it('says the part’s figures could not be read once, in the page’s messages with Retry, in either view', async () => {
    stub.estimateError = new Error('Could not read the estimate.')
    await openPage()
    showPartDetails()
    await waitFor(() => expect(messages()).toBe('Could not read the estimate.Retry'))
    expect(messageAlerts()).toHaveLength(1)
    expect(within(partDetails()!).queryByRole('alert')).toBeNull()
    // Review Plan shows none of its panels without the figures: why, and Retry, said once.
    atStage('review')
    await waitFor(() => expect(messages()).toBe('Could not read the estimate.Retry'))
    expect(screen.getAllByText('Could not read the estimate.')).toHaveLength(1)
    expect(resultsTree()).toBeNull()
    expect(partDetails()).toBeNull()
    expect(action('Approve Plan')).toBeDisabled()
    stub.estimateError = null
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(resultsTree()).not.toBeNull())
  })

  it('stays open with no fold to press while a fixed box has a problem, the edit done with', async () => {
    const sized = {
      ...ESTIMATE,
      sizeMm: { length: 40, width: 20, height: 10 },
    } as unknown as EstimateStatePayload
    await openPage({ estimate: sized })
    showPartDetails()
    const details = openedPartDetails()
    fireEvent.click(await details.findByRole('button', { name: 'Edit' }))
    await userEvent.click(details.getByRole('combobox', { name: 'Mode' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Fixed Box' }))
    await waitFor(() => expect(applyButton()).not.toBeDisabled())
    fireEvent.change(details.getByLabelText(/^Z/), { target: { value: '0.25' } })
    expect(await details.findByRole('alert')).toHaveTextContent(/outside the box along Z\.$/)
    fireEvent.click(details.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('form', { name: 'Edit stock' })).toBeNull()
    expect(details.getByRole('alert')).toHaveTextContent(/outside the box along Z\.$/)
    expect(details.queryByRole('button', { name: /^Bracket/ })).toBeNull()
  })
})

describe('the part’s summary', () => {
  it('counts setups and orientations from Toolpath’s plan in Review Plan, and no times', async () => {
    // No folder of the person's: Toolpath's plan holds the part twice, from +Z and +X.
    await openPage({
      stage: 'review',
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    const summary = screen.getByRole('complementary', { name: 'Bracket details' })
    const count = (label: string) => within(summary).getByText(label).nextElementSibling
    expect(count('Setups')).toHaveTextContent('2')
    expect(count('Orientations')).toHaveTextContent('2')
    // Times, and what they are made of, are the Estimate's.
    for (const label of ['Machining time', 'Operations', 'Unique tools']) {
      expect(within(summary).queryByText(label)).toBeNull()
    }
  })

  it('names the process the plan’s inputs were started from in Review Plan', async () => {
    stub.processes = [
      {
        id: 'steel-umc',
        name: 'Steel UMC',
        isDefault: false,
        materialId: null,
        machineProfileId: null,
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
      },
    ]
    const draft = draftOf()
    await openPage({
      stage: 'review',
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: {
        ...draft,
        ...planOfFolders([]),
        inputs: { ...draft.inputs, processId: 'steel-umc' },
      },
    })
    const summary = within(screen.getByRole('complementary', { name: 'Bracket details' }))
    const fold = summary.getByRole('button', { name: /Material & stock/ })
    if (fold.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(fold)
    }
    expect((await summary.findByText('Process')).nextElementSibling).toHaveTextContent('Steel UMC')
  })

  // The part's details show while its row is pressed (D-28).
  it('is the right column’s card in Plan Part too, with nothing open: the analysis, and the inputs edited', async () => {
    await openPage({ part: { ...PART, size: '20 × 10 × 5 mm' }, estimate: ESTIMATE })
    showPartDetails()
    const details = within(partDetails()!)
    const fact = (label: string) => details.getByText(label).nextElementSibling
    expect(fact('Size')).toHaveTextContent('20 × 10 × 5 mm')
    expect(fact('Features')).toHaveTextContent('4')
    expect(details.queryByText('Directions')).toBeNull()
    expect(details.queryByText('Regions')).toBeNull()
    // Nothing of Toolpath's plan: its counts are Review Plan's, its times the Estimate's.
    for (const label of [
      'Setups',
      'Orientations',
      'Machining time',
      'Operations',
      'Unique tools',
    ]) {
      expect(details.queryByText(label)).toBeNull()
    }
    // The stock as asked for and the material edited in place: no dialog. The machine and tool
    // crib are each setup's, on its card.
    expect(await details.findByRole('button', { name: 'Edit' })).not.toBeDisabled()
    expect(details.getByText('Automatic')).toBeInTheDocument()
    expect(details.getByText('Material')).toBeInTheDocument()
    expect(details.queryByText('Machine')).toBeNull()
    expect(details.queryByText('Tool Crib')).toBeNull()
    expect(details.queryByRole('button', { name: 'Part settings' })).toBeNull()
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
    expect(partDetails()).toBeNull()
    // A folder's card says nothing of the machine or material: they are the part's.
    expect(screen.queryByText('Machine and material')).toBeNull()
    // Escape closes the folder, back to Inspect: the part's details again only from its row.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(partDetails()).toBeNull()
    showPartDetails()
    expect(partDetails()).toBeInTheDocument()
  })

  /** The part's inputs as applied: aluminium on a Haas, with the libraries given. */
  const appliedWith = (...toolCrib: Array<string>) => ({
    ...draftOf(),
    inputs: {
      materialId: 'm1',
      machineProfileId: 'x1',
      toolCrib: toolCrib.map((id) => ({ kind: 'implicit' as const, id })),
      stock: { policy: null, profileId: null },
      dfmRuleSetIds: [],
      processId: null,
    },
  })

  describe('a process picked', () => {
    const flatBar = defaultStock('automaticFlatBar', 'mm')
    const roundStock = defaultStock('automaticRoundStock', 'mm')
    /** Steel on the UMC, cut from round stock, its own crib — one library since deleted — and rules. */
    const STEEL_UMC = {
      id: 'steel-umc',
      name: 'Steel UMC',
      isDefault: false,
      materialId: 'm2',
      machineProfileId: 'x2',
      toolCrib: [
        { kind: 'implicit' as const, id: 'Steel tools' },
        { kind: 'implicit' as const, id: 'Deleted tools' },
      ],
      stockProfileId: 'round',
      dfmRuleSetIds: ['deep'],
      names: {
        material: '1018 Steel',
        machine: 'UMC-750',
        implicitLibraries: ['Steel tools'],
        explicitLibraries: 0,
        stock: 'Round',
        dfmRuleSets: ['Deep work'],
      },
    }
    beforeEach(() => {
      stub.libraries = [library('Default tools', ['N'], true), library('Steel tools', ['P'])]
      stub.materials = [
        { id: 'm1', name: '6061-T6', family: 'N' },
        { id: 'm2', name: '1018 Steel', family: 'P' },
      ] as Array<MaterialSummary>
      stub.machines = [
        { id: 'x1', name: 'Haas VF-2', processes: ['3axis'], maxTiltDeg: null },
        { id: 'x2', name: 'UMC-750', processes: ['3axis', '3+2'], maxTiltDeg: 110 },
      ] as Array<MachineProfileSummary>
      stub.stockProfiles = [
        { id: 'flat', name: 'Flat', units: 'mm', settings: flatBar },
        { id: 'round', name: 'Round', units: 'mm', settings: roundStock },
      ]
      stub.ruleSets = [{ id: 'deep', name: 'Deep work', rules: [] }] as Array<DfmRuleSetSummary>
      stub.processes = [STEEL_UMC]
    })
    const pick = async () => {
      showPartDetails()
      const details = within(partDetails()!)
      const picker = await details.findByRole('button', { name: 'Process' })
      await waitFor(() => expect(picker).not.toBeDisabled())
      await userEvent.click(picker)
      await userEvent.click(await screen.findByRole('option', { name: 'Steel UMC' }))
      return details
    }

    // The part's details show while its row is pressed (D-28).
    it('replaces the five settings in one step Undo takes back, and Apply sends the process', async () => {
      await openPage({
        estimate: ESTIMATE,
        draft: {
          ...appliedWith('Default tools'),
          inputs: {
            ...appliedWith('Default tools').inputs,
            stock: { policy: flatBar, profileId: 'flat' },
          },
        },
      })
      const details = await pick()
      expect(details.getByRole('button', { name: 'Process' })).toHaveTextContent('Steel UMC')
      fireEvent.click(undoButton())
      expectNothingHeld()
      fireEvent.click(redoButton())
      await clickApply()
      expect(stub.server!.inputs).toEqual({
        materialId: 'm2',
        machineProfileId: 'x2',
        // The library deleted since the process was saved left out.
        toolCrib: [{ kind: 'implicit', id: 'Steel tools' }],
        stock: { policy: roundStock, profileId: 'round' },
        dfmRuleSetIds: ['deep'],
        processId: 'steel-umc',
      })
    })

    it('keeps a fixed stock, the rest replaced', async () => {
      const box = {
        mode: 'fixedBox' as const,
        dimensions: { x: 50, y: 40, z: 20 },
        position: 'modelCentered' as const,
      }
      await openPage({
        estimate: ESTIMATE,
        draft: {
          ...appliedWith('Default tools'),
          inputs: {
            ...appliedWith('Default tools').inputs,
            stock: { policy: box, profileId: null },
          },
        },
      })
      await pick()
      await clickApply()
      expect(stub.server!.inputs).toMatchObject({
        materialId: 'm2',
        stock: { policy: box, profileId: null },
        processId: 'steel-umc',
      })
    })
  })

  // The part's details show while its row is pressed (D-28).
  it('chooses a material for a part saved with none', async () => {
    stub.libraries = [library('Default tools', ['N'], true)]
    stub.materials = [{ id: 'm1', name: '6061-T6', family: 'N' }] as Array<MaterialSummary>
    await openPage({ estimate: ESTIMATE })
    showPartDetails()
    const details = within(partDetails()!)
    await userEvent.click(await details.findByRole('button', { name: 'Material' }))
    await userEvent.click(await screen.findByRole('option', { name: /^6061-T6/ }))
    expect(details.queryByRole('alert')).toBeNull()
    await clickApply()
    expect(stub.server!.inputs).toMatchObject({ materialId: 'm1' })
  })

  // The part's details show while its row is pressed (D-28).
  it('holds DFM rule sets for Apply, one step Undo takes back, none read as All sets', async () => {
    stub.ruleSets = [
      { id: 'std', name: 'Standard checks', rules: [] },
      { id: 'fine', name: 'Fine features', rules: [] },
    ]
    await openPage({ estimate: ESTIMATE, draft: appliedWith('Default tools') })
    showPartDetails()
    const details = within(partDetails()!)
    const picker = await details.findByRole('button', { name: /^Rules/ })
    await waitFor(() => expect(picker).toHaveTextContent('All sets'))
    /** Fine features ticked, or unticked, in the open list, which is closed again. */
    const toggleFine = async () => {
      await userEvent.click(picker)
      await userEvent.click(await screen.findByRole('checkbox', { name: /^Fine features/ }))
      await userEvent.keyboard('{Escape}')
    }
    await toggleFine()
    expect(picker).toHaveTextContent('Fine features')
    expect(applyButton()).not.toBeDisabled()
    // The last set unticked, the part is checked against every set again: nothing is held.
    await toggleFine()
    expect(picker).toHaveTextContent('All sets')
    expectNothingHeld()
    await toggleFine()
    fireEvent.click(undoButton())
    expectNothingHeld()
    fireEvent.click(redoButton())
    await clickApply()
    expect(stub.server!.inputs.dfmRuleSetIds).toEqual(['fine'])
  })

  // The part's details show while its row is pressed (D-28).
  it('lets go of stock typed so it makes none once the stock moves under the editor', async () => {
    await openPage({ estimate: ESTIMATE })
    showPartDetails()
    const details = within(partDetails()!)
    fireEvent.click(await details.findByRole('button', { name: 'Edit' }))
    const fixedBox = async () => {
      await userEvent.click(details.getByRole('combobox', { name: 'Mode' }))
      await userEvent.click(await screen.findByRole('option', { name: 'Fixed Box' }))
    }
    await fixedBox()
    fireEvent.change(details.getByLabelText(/^Z/), { target: { value: '' } })
    expect(await details.findByRole('alert')).toBeInTheDocument()
    fireEvent.click(discardButton())
    // Back on the stock as applied, with nothing wrong: the next edit can be applied.
    await waitFor(() => expect(details.queryByRole('alert')).toBeNull())
    expect(details.getByRole('combobox', { name: 'Mode' })).toHaveTextContent('Automatic')
    await fixedBox()
    await waitFor(() => expect(applyButton()).not.toBeDisabled())
  })

  // The part's details show while its row is pressed (D-28).
  it('previews held stock on the part, held for Apply, and sends it with Apply alone', async () => {
    await openPage({ estimate: ESTIMATE })
    showPartDetails()
    const details = within(partDetails()!)
    fireEvent.click(await details.findByRole('button', { name: 'Edit' }))
    await userEvent.click(details.getByRole('combobox', { name: 'Mode' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Fixed Box' }))
    await waitFor(() =>
      expect(viewer().stockPreview).toMatchObject({ policy: { mode: 'fixedBox' } }),
    )
    expect(viewer().stock).toBeNull()
    // Held: Apply is offered, and nothing more is said of it.
    expect(applyButton()).toBeInTheDocument()
    expect(details.queryByText(/^Stock changed/)).toBeNull()
    // Typed so it makes no stock: said there, never held, and Apply waits for it.
    fireEvent.change(details.getByLabelText(/^Z/), { target: { value: '' } })
    expect(await details.findByRole('alert')).toBeInTheDocument()
    await expectGreyed(applyButton(), 'Fix the stock first')
    fireEvent.change(details.getByLabelText(/^Z/), { target: { value: '2' } })
    await waitFor(() => expect(applyButton()).not.toBeDisabled())
    // The editing session is one step: undone, the stock is as applied.
    fireEvent.click(undoButton())
    expect(viewer().stockPreview).toBeNull()
    expectNothingHeld()
    fireEvent.click(redoButton())
    expect(stub.server!.version).toBe(1)
    fireEvent.click(details.getByRole('button', { name: 'Done' }))
    await clickApply()
    expect(stub.server!.inputs.stock).toMatchObject({
      policy: { mode: 'fixedBox' },
      profileId: null,
    })
  })

  // The part's details show while its row is pressed (D-28).
  it('holds a fixed box in the part’s axes, and waits on a first folder and the part’s fit to apply it', async () => {
    const sized = {
      ...ESTIMATE,
      sizeMm: { length: 40, width: 20, height: 10 },
    } as unknown as EstimateStatePayload
    await openPage({
      mountAt: 'setup',
      estimate: sized,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    showPartDetails()
    const details = within(partDetails()!)
    fireEvent.click(await details.findByRole('button', { name: 'Edit' }))
    await userEvent.click(details.getByRole('combobox', { name: 'Mode' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Fixed Box' }))
    // No folder to measure it from: previewed nowhere, said beside it, and Apply waits.
    await waitFor(() => expect(viewer().stockPreview).toMatchObject({ first: null }))
    expect(await details.findByRole('alert')).toHaveTextContent(NO_FIRST_SETUP)
    await expectGreyed(applyButton(), NO_FIRST_SETUP)
    fireEvent.click(details.getByRole('button', { name: 'Done' }))
    expect(details.getByRole('alert')).toHaveTextContent(NO_FIRST_SETUP)
  })

  // The part's details show while its row is pressed (D-28).
  it('says how far the part stands outside a fixed box, and Apply waits for it', async () => {
    const sized = {
      ...ESTIMATE,
      sizeMm: { length: 40, width: 20, height: 10 },
    } as unknown as EstimateStatePayload
    await openPage({ estimate: sized })
    showPartDetails()
    const details = within(partDetails()!)
    fireEvent.click(await details.findByRole('button', { name: 'Edit' }))
    await userEvent.click(details.getByRole('combobox', { name: 'Mode' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Fixed Box' }))
    await waitFor(() => expect(viewer().stockPreview).toMatchObject({ first: up }))
    await waitFor(() => expect(applyButton()).not.toBeDisabled())
    fireEvent.change(details.getByLabelText(/^Z/), { target: { value: '0.25' } })
    expect(await details.findByRole('alert')).toHaveTextContent(/outside the box along Z\.$/)
    await expectGreyed(applyButton(), 'Fix the stock first')
  })

  // The part's details show while its row is pressed (D-28).
  it('greys the inputs with why on a locked revision, never hiding them', async () => {
    await openPage({ locked: true, estimate: ESTIMATE })
    showPartDetails()
    const details = within(partDetails()!)
    await expectGreyed(await details.findByRole('button', { name: 'Edit' }), LOCKED)
    expect(details.getByText('Material')).toBeInTheDocument()
  })

  it('reads the inputs in Review Plan, with nothing to edit them', async () => {
    const fixed = {
      ...ESTIMATE,
      stock: {
        policy: {
          mode: 'fixedBox',
          dimensions: { x: 30, y: 40, z: 50 },
          position: 'modelCentered',
        },
        profileId: null,
        version: 1,
      },
      material: { id: 'm1', name: '6061-T6', family: 'aluminum' },
      machineProfile: { id: 'x1', name: 'Haas VF-2' },
    } as unknown as EstimateStatePayload
    await openPage({ stage: 'review', estimate: fixed })
    const details = openedPartDetails()
    const row = (label: string) => details.getByText(label).nextElementSibling
    // Folded to a line on entry, each of them says what it holds when opened.
    fireEvent.click(await details.findByRole('button', { name: /^Material & stock/ }))
    expect(await details.findByText('Fixed Box')).toBeInTheDocument()
    expect(details.getByText('30 x 40 x 50 mm')).toBeInTheDocument()
    expect(row('Material')).toHaveTextContent('6061-T6')
    // The machine and crib are each setup's: Review Plan's tree names each setup's machine.
    expect(details.queryByText('Machine')).toBeNull()
    expect(details.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(details.queryByRole('combobox')).toBeNull()
    expect(details.queryByRole('button', { name: 'Part settings' })).toBeNull()
  })

  it('draws the last run’s stock in Review Plan alone; Plan Part previews only the stock asked for', async () => {
    const run = {
      ...ESTIMATE,
      baseline: {
        setups: [],
        stock: {
          lower: { x: 0, y: 0, z: 0 },
          upper: { x: 20, y: 20, z: 20 },
          frame: {
            location: { x: 0, y: 0, z: 0 },
            axis: { x: 0, y: 0, z: 1 },
            refDirection: { x: 1, y: 0, z: 0 },
          },
        },
      },
    } as unknown as EstimateStatePayload
    await openPage({ stage: 'review', estimate: run })
    await waitFor(() => expect(viewer().stock).toBeTruthy())
    atStage('setup')
    expect(viewer().stock).toBeNull()
    expect(viewer().stockPreview).toBeNull()
  })

  // The part's details show in Plan Part while its row is pressed (D-28).
  it('carries the DFM watch list and view in Review Plan alone: results, with no DFM view in Plan Part', async () => {
    await openPage({ stage: 'review', estimate: FLAGGED, paintDefaults: true })
    openDfmRule()
    expect(flagRow()).toBeInTheDocument()
    // The view is the toggle's, over the viewer: a flag picked leaves it as it was (D-77).
    expect(dfmButton()?.pressed).toBe(false)
    act(() => dfmButton()!.onClick())
    expect(dfmButton()?.pressed).toBe(true)
    atStage('setup')
    showPartDetails()
    expect(partDetails()).toBeInTheDocument()
    expect(flagRow()).toBeNull()
    // The view goes with Results: Plan Part offers Selected and Directions.
    expect(dfmButton()).toBeUndefined()
    expect(viewItem('Not Machined')).toBeNull()
    expect(viewShown()).toBe('Selected')
    // Back in Review Plan, the view chosen there returns.
    atStage('review')
    expect(dfmButton()?.pressed).toBe(true)
  })

  it('says what rules a feature breaks in Review Plan alone: DFM flags are results', async () => {
    const dfm = {
      rulesKey: 'r',
      checkedAt: '2026-01-01',
      geometry: true,
      checked: { rules: 1, sets: 1 },
      flags: [
        {
          key: 'c0ffee',
          target: 'feature',
          label: 'Pocket',
          tag: 'c0ffee',
          tags: ['c0ffee'],
          color: 'yellow',
          hits: [
            {
              rule: {
                ...makeRule('feature', 'hole', 'ld', 'mm', { id: 'r', value: 8 }),
                setId: 's',
              },
              metric: 'ld',
              value: 10,
              over: 1.25,
            },
          ],
        },
      ],
      stale: false,
    }
    await openPage({ stage: 'review', estimate: { ...ESTIMATE, dfm } as EstimateStatePayload })
    await clickPart(pick(2))
    const broken = /^L\/D to top of part 10/
    expect(within(featureSection()).getByText(broken)).toBeInTheDocument()
    atStage('setup')
    await clickPart(pick(2))
    expect(featureHeading(/^Pocket/)).toBeInTheDocument()
    expect(within(featureSection()).queryByText(broken)).toBeNull()
  })

  it('waits for a first plan’s times before Review Plan shows its DFM flags', async () => {
    const planned = { ...PART, planned: true, state: { kind: 'planning' } } as PartSummary
    await openPage({ stage: 'review', part: planned, estimate: ESTIMATE })
    expect(await screen.findAllByRole('status', { name: 'Planning…' })).toHaveLength(1)
    expect(partDetails()).toBeNull()
    expect(screen.queryByText('Rules are checked once machining times land.')).toBeNull()
    showPart(PART)
    await waitFor(() => expect(resultsTree()).not.toBeNull())
    expect(partDetails()).not.toBeNull()
  })

  it('shows none of the last price’s flags while Toolpath times a new plan, and no recheck', async () => {
    const dfm = {
      rulesKey: 'r',
      checkedAt: '2026-01-01',
      geometry: true,
      checked: { rules: 1, sets: 1 },
      flags: [],
      stale: true,
    }
    const priced = {
      ...ESTIMATE,
      baseline: { partId: 'p1', planId: 'plan-1', setups: [] },
      dfm,
    } as unknown as EstimateStatePayload
    // Planned, its times on the way: the flags in hand are of the last times, so not shown.
    const updating = { ...PART, planned: true, state: { kind: 'updating' } } as PartSummary
    const { unmount } = await openPage({ stage: 'review', part: updating, estimate: priced })
    expect(partDetails()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Recheck' })).toBeNull()
    unmount()
    // Priced, nothing at work: the flags are the plan's, and can be checked again.
    await openPage({ stage: 'review', estimate: priced })
    openedPartDetails()
    expect(await screen.findByRole('button', { name: 'Recheck' })).toBeInTheDocument()
  })
})

describe('a part with no model', () => {
  it('chooses its material and applies it, its plan not edited', async () => {
    stub.noModel = true
    stub.libraries = [library('Default tools', ['N'], true)]
    stub.materials = [{ id: 'm1', name: '6061-T6', family: 'N' }] as Array<MaterialSummary>
    stub.machines = [
      { id: 'x1', name: 'Haas VF-2', processes: ['3axis'], maxTiltDeg: null },
    ] as Array<MachineProfileSummary>
    stub.server = draftOf()
    stub.estimate = ESTIMATE
    const failed = {
      ...PART,
      state: { kind: 'analysis_failed', error: 'Bad file' },
    } as unknown as PartSummary
    render(page(false, failed))
    shown = { rerender: () => undefined, locked: false, part: failed }
    // Shown as the page opens (D-28).
    await waitFor(() => expect(partDetails()).toBeInTheDocument())
    const details = openedPartDetails()
    await userEvent.click(await details.findByRole('button', { name: 'Material' }))
    await userEvent.click(await screen.findByRole('option', { name: /^6061-T6/ }))
    expect(details.queryByRole('alert')).toBeNull()
    // Its plan can't be edited: the tree offers no way to.
    expect(within(planTree()).queryByRole('button', { name: 'Auto setups' })).toBeNull()
    fireEvent.click(applyButton())
    await waitFor(() => expect(stub.server!.version).toBe(2))
    expect(stub.server.inputs).toMatchObject({ materialId: 'm1' })
    expect(foldersOf(stub.server)).toEqual(foldersOf(draftOf()))
  })

  it('offers Discard for plan edits kept from before, which puts the plan back as saved', async () => {
    stub.noModel = true
    stub.server = draftOf()
    stub.estimate = ESTIMATE
    const failed = {
      ...PART,
      state: { kind: 'analysis_failed', error: 'Bad file' },
    } as unknown as PartSummary
    // An ignored face kept in the browser from before the part lost its model.
    writePlanEdits(failed.id, {
      version: stub.server.version,
      intent: { ...draftOf(), done: [7], doneKernel: 'k1' },
    })
    render(page(false, failed))
    shown = { rerender: () => undefined, locked: false, part: failed }
    await waitFor(() => expect(discardButton()).not.toBeDisabled())
    fireEvent.click(discardButton())
    await waitFor(() => expect(discardButton()).toBeDisabled())
    // Nothing is said of it (D-45): the page's messages say only that the part has no model.
    expect(screen.queryByText('Changes discarded.')).toBeNull()
    expect(messages()).toBe('Toolpath could not analyze this part, so it has no model to plan on.')
    await waitFor(() => expect(readPlanEdits(failed.id)).toBeNull())
  })
})

describe('the feature section', () => {
  const clearFeature = () => fireEvent.click(screen.getByRole('button', { name: 'Close Feature' }))
  const feature = () => within(featureSection())
  const partRow = () => within(planTree()).getByRole('button', { name: 'Bracket' })
  const click = (region: number) => clickPart(pick(region))
  const clickOff = () => act(() => viewer().onMiss!())
  const openFolder = () =>
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
  const ignoreCard = () => screen.queryByRole('region', { name: 'Ignore' })
  /** What the page shows, by its text and what the part draws: two ways to one place read alike. */
  const scene = () => ({
    feature: screen.queryByRole('region', { name: 'Feature' })?.textContent ?? null,
    ignoreBox: ignoreCard()?.textContent ?? null,
    details: partDetails() !== null,
    detailsText: partDetails()?.textContent,
    tree: document.querySelector('[data-plan-tree]')?.textContent,
    partPressed: partRow().getAttribute('aria-pressed'),
    ignorePressed: within(planTree())
      .getByRole('button', { name: /^Ignore, / })
      .getAttribute('aria-pressed'),
    status: messages(),
    selection: viewer().selection,
    highlights: viewer().highlights,
    pickedRegions: viewer().pickedRegions,
    regionHighlights: viewer().regionHighlights,
    isolate: viewer().isolate,
  })

  it('opens on the part’s details; in Inspect, hover lights what a click selects, orange in the feature box: no mode, no tools (workflow 1)', async () => {
    await openPage()
    expect(partDetails()).toBeInTheDocument()
    expect(partRow()).toHaveAttribute('aria-pressed', 'true')
    // Its row pressed again: Inspect, at its prompt.
    fireEvent.click(partRow())
    expect(featurePrompt()).toBeInTheDocument()
    expect(partDetails()).toBeNull()
    expect(partRow()).toHaveAttribute('aria-pressed', 'false')
    // Nothing selected, nothing to close; and there is no Inspect to turn on.
    expect(screen.queryByRole('button', { name: 'Close feature' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Inspect' })).toBeNull()
    expect(screen.queryByRole('toolbar', { name: 'Plan tools' })).toBeNull()
    // What a click would select is lit under the pointer.
    act(() => viewer().onHoverFeature?.(pick(4)))
    expect(hoverLit()).toEqual([4])
    act(() => viewer().onHoverFeature?.(null))
    await click(2)
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    expect(orangeRegions()).toEqual([2, 3])
    // Only the way it is cut is pointed out.
    expect(viewer().arrows).toEqual([0])
    // Escape puts it down.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(featurePrompt()).toBeInTheDocument()
    expect(orangeRegions()).toEqual([])
    expectNothingHeld()
  })

  it('puts the feature down on a click off the part, ✕ or Escape; the part’s row or a folder replaces it', async () => {
    await openPage()
    // In Inspect: the part's row, pressed as the page opens, pressed again (D-28).
    fireEvent.click(partRow())
    // Nothing selected, a click off the part is nothing.
    clickOff()
    expect(featurePrompt()).toBeInTheDocument()
    await click(2)
    // Picked from the part in Inspect: nothing to go back to.
    expect(screen.queryByRole('button', { name: /^‹/ })).toBeNull()
    clickOff()
    expect(featurePrompt()).toBeInTheDocument()
    await click(2)
    fireEvent.click(screen.getByRole('button', { name: 'Close feature' }))
    expect(featurePrompt()).toBeInTheDocument()
    await click(2)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(featurePrompt()).toBeInTheDocument()
    // The part's row, and a folder's, each take the column, the feature put down.
    await click(2)
    fireEvent.click(partRow())
    expect(partDetails()).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    fireEvent.click(partRow())
    await click(2)
    openFolder()
    expect(folderCard()).toBeInTheDocument()
    expect(orangeRegions()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(featurePrompt()).toBeInTheDocument()
  })

  it('is the same page as Ignore opens, from Inspect or with a feature selected', async () => {
    await openPage()
    // In Inspect (D-28).
    fireEvent.click(partRow())
    // The Ignore row opens its tray box, and closes it pressed again.
    const ignore = () =>
      fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    ignore()
    const fromInspect = scene()
    expect(fromInspect).toMatchObject({
      details: false,
      partPressed: 'false',
      ignorePressed: 'true',
    })
    expect(fromInspect.ignoreBox).not.toBeNull()
    // Closed again, then opened with a feature selected: the feature is put down.
    ignore()
    expect(featurePrompt()).toBeInTheDocument()
    await click(2)
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    ignore()
    expect(scene()).toEqual(fromInspect)
  })

  it('keeps a stock edit through a click off the part and a feature looked at; a folder opened, or Review Plan, ends it', async () => {
    await openPage({ estimate: ESTIMATE })
    const stockForm = () => screen.queryByRole('form', { name: 'Edit stock' })
    showPartDetails()
    fireEvent.click(await openedPartDetails().findByRole('button', { name: 'Edit' }))
    expect(stockForm()).toBeInTheDocument()
    clickOff()
    expect(stockForm()).toBeInTheDocument()
    // A feature clicked takes the column (D-28); its way back finds the edit as it was.
    await click(2)
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    fireEvent.click(feature().getByRole('button', { name: '‹ Part' }))
    expect(stockForm()).toBeInTheDocument()
    // A folder opened ends it: back at the part, the edit is gone.
    openFolder()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    showPartDetails()
    expect(stockForm()).toBeNull()
    // Edited in Plan Part only: moved on, the edit goes, and is not there on the way back.
    fireEvent.click(openedPartDetails().getByRole('button', { name: 'Edit' }))
    atStage('review')
    expect(stockForm()).toBeNull()
    atStage('setup')
    showPartDetails()
    expect(stockForm()).toBeNull()
  })

  it('isolates the selected feature, through another reading of it; a click on the hidden part is a click off it', async () => {
    // Review Plan's Feature section (D-30): Plan Part's feature box has no view tools.
    await openPage({ stage: 'review' })
    await click(2)
    fireEvent.click(feature().getByRole('button', { name: /^Isolate/ }))
    expect(viewer().isolate).toBe(true)
    expect(feature().getByRole('button', { name: /^Isolate/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // Face 3 is the pocket's too: selected again there, it is still drawn alone.
    await click(3)
    expect(viewer().selection).toEqual(['c0ffee'])
    expect(viewer().isolate).toBe(true)
    // The slot's face isn't drawn: clicking where it is puts the feature down, Isolate with it.
    await click(4)
    expect(featurePrompt()).toBeInTheDocument()
    expect(viewer().isolate).toBe(false)
    await click(2)
    expect(viewer().isolate).toBe(false)
    // Pressed again, it stops.
    fireEvent.click(feature().getByRole('button', { name: /^Isolate/ }))
    fireEvent.click(feature().getByRole('button', { name: /^Isolate/ }))
    expect(viewer().isolate).toBe(false)
    expect(viewer().selection).toEqual(['c0ffee'])
  })

  it('zooms to the selected feature, and the zoom goes with it', async () => {
    // Review Plan's Feature section (D-30): Plan Part's feature box has no view tools.
    await openPage({ stage: 'review' })
    await click(2)
    expect(viewer().frameRegions).toBeNull()
    fireEvent.click(feature().getByRole('button', { name: /^Zoom to/ }))
    expect(viewer().frameRegions).toMatchObject({ regions: [2, 3] })
    clearFeature()
    expect(viewer().frameRegions).toBeNull()
    // Another feature selected is looked at as the part stands.
    await click(2)
    fireEvent.click(feature().getByRole('button', { name: /^Zoom to/ }))
    await click(1)
    expect(viewer().frameRegions).toBeNull()
  })

  it('asks in the pop-up which feature a click on a face two features share means, each lit as hovered (D-15)', async () => {
    await openPage()
    // Where a click would ask, hover lights just the region.
    act(() => viewer().onHoverFeature?.(pick(3)))
    expect(hoverLit()).toEqual([3])
    await click(3)
    const popup = () => within(screen.getByRole('menu', { name: 'Region 3 is in 2 features' }))
    const rows = () =>
      popup()
        .getAllByRole('menuitem')
        .filter((each) => each.hasAttribute('data-choice-row'))
    // Each candidate's type and regions, and in Inspect its direction; smallest first.
    expect(rows().map((each) => each.textContent)).toEqual([
      'Face1 region · from +Z',
      'Pocket2 regions · from +Z',
    ])
    // Nothing is selected until the choice: the part's details stay. Nothing is written over the part.
    expect(partDetails()).toBeInTheDocument()
    expect(messages()).toBe('')
    // The pointer on a row lights it on the part.
    fireEvent.mouseEnter(rows()[1]!)
    expect(
      (viewer().regionHighlights ?? [])
        .filter((each) => each.color === 0xf97316 && each.weight === 0.9)
        .map((each) => each.region),
    ).toEqual([2, 3])
    fireEvent.click(rows()[0]!)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
    // Under the pointer still, hover is drawn over it; the pointer gone, it is orange (D-37).
    expect(hoverLit()).toEqual([3])
    act(() => viewer().onHoverFeature?.(null))
    expect(orangeRegions()).toEqual([3])
    // A click off the pop-up cancels it, and does nothing else.
    await click(3)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
    // Enter on a row chooses it.
    await click(3)
    rows()[1]!.focus()
    fireEvent.click(rows()[1]!)
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    // Nothing was edited by any of it.
    expectNothingHeld()
  })

  it('names the folder holding a candidate in the pop-up; Delete takes the feature picked out of its folder', async () => {
    await openPage({ draft: draftOf(['floor']), count: 3 })
    await click(3)
    const popup = within(screen.getByRole('menu', { name: 'Region 3 is in 2 features' }))
    const face = popup.getByRole('menuitem', { name: /^Face/ })
    expect(face).toHaveTextContent('Face1 region · from +Z · Folder 1')
    fireEvent.click(face)
    expect(within(featureSection()).getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
    // The tree follows the selected feature, in the folder it is pinned in.
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(within(featureSection()).getByText('Toolpath Decides')).toBeInTheDocument()
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
  })

  it('pins a feature from its box to a folder facing its way; Leave to Toolpath and Ignore act at once too, each one Undo step (D-19)', async () => {
    await openPage()
    await click(1)
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    expect(feature().getByRole('button', { name: 'Leave to Toolpath' })).toBeDisabled()
    await userEvent.hover(feature().getByRole('button', { name: 'Leave to Toolpath' }))
    expect(await screen.findByText('Left to Toolpath already')).toBeInTheDocument()
    fireEvent.click(feature().getByRole('button', { name: /^Pin to/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Pin to Folder 1/ }))
    expect(feature().getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
    expect(applyButton()).not.toBeDisabled()
    // Still selected, in its box: its folder opens only from its pencil.
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
    expect(folderCard()).toBeNull()
    fireEvent.click(feature().getByRole('button', { name: 'Leave to Toolpath' }))
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    fireEvent.click(feature().getByRole('button', { name: 'Ignore' }))
    expect(feature().getByText('Ignored')).toBeInTheDocument()
    expect(feature().getByRole('button', { name: 'Unignore' })).toBeInTheDocument()
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 2' })).toBeInTheDocument()
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
    fireEvent.click(undoButton())
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 0' })).toBeInTheDocument()
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    fireEvent.click(undoButton())
    expect(feature().getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
    fireEvent.click(undoButton())
    expectNothingHeld()
  })

  it('selects a feature clicked on the part, its folder left shut; its pencil opens it for editing there (workflow 6)', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    await click(2)
    // In Inspect a click opens no folder: the feature box, where it is now, its pencil per folder.
    expect(folderCard()).toBeNull()
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    // The Regions row says how many, once: no subtitle repeats it.
    expect(feature().getAllByText('2 regions')).toHaveLength(1)
    expect(feature().getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
    // Its type in the page's words, as its rows name it.
    expect(feature().getByText('Pocket', { selector: 'dd' })).toBeInTheDocument()
    expect(feature().getByText('+Z')).toBeInTheDocument()
    fireEvent.click(feature().getByRole('button', { name: 'Edit in Folder 1' }))
    // Its folder opens with "Editing Pocket", its regions selected; Save is always live (D-32).
    expect(folderCard()).toBeInTheDocument()
    const editing = within(screen.getByRole('group', { name: 'Editing' }))
    expect(editing.getByText('Editing Pocket')).toBeInTheDocument()
    expect(editing.getAllByRole('listitem').map((each) => each.textContent)).toEqual([
      'Region 2',
      'Region 3',
    ])
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled()
    // A region clicked out: bare, no hatch, as staged to come out (D-63); the one kept orange over
    // the folder's colour. Save makes it custom.
    await click(3)
    expect(paintOf(3)).toBeUndefined()
    expect(hatchedOrange()).toEqual([])
    expect(orangeRegions()).toEqual([2])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    // Save closes the card, as every Confirm does (D-87).
    expect(folderCard()).toBeNull()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toEqual([{ regions: [2], preparationId: 'prep-1' }])
  })

  it('opens the setup its badge names in Review Plan, the selection kept', async () => {
    await openPage({ stage: 'review', plan: PLAN_WITH_SIDE, count: 2 })
    fireEvent.click(screen.getByRole('button', { name: 'Setup 2' }))
    await click(1)
    fireEvent.click(feature().getByRole('button', { name: /^Zoom to/ }))
    fireEvent.click(feature().getByRole('button', { name: /^Folder 1/ }))
    expect(within(resultsTree()!).getByRole('button', { name: 'Folder 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(viewer().selection).toEqual(['planned'])
    expect(viewer().frameRegions).toMatchObject({ regions: [1, 6] })
  })

  it('never puts an isolated feature down on a right click off it', async () => {
    // Review Plan's Feature section (D-30): Plan Part's feature box has no view tools.
    await openPage({ stage: 'review' })
    await click(2)
    fireEvent.click(feature().getByRole('button', { name: /^Isolate/ }))
    await clickPart(rightPick(4))
    expect(viewer().selection).toEqual(['c0ffee'])
    expect(viewer().isolate).toBe(true)
    // A left click there is a click off it.
    await click(4)
    expect(featurePrompt()).toBeInTheDocument()
  })

  it('shows a face no feature includes as its region alone, orange, with nothing to pin', async () => {
    await openPage()
    await click(5)
    expect(featureHeading(/^Region 5$/)).toBeInTheDocument()
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    // No type, and read from no direction.
    expect(feature().getAllByText('—', { selector: 'dd' })).toHaveLength(2)
    expect(feature().getByRole('button', { name: 'Leave to Toolpath' })).toBeDisabled()
    expect(orangeRegions()).toEqual([5])
    fireEvent.click(feature().getByRole('button', { name: /^Pin to/ }))
    expect(
      await screen.findByRole('menuitem', { name: /Not a feature Toolpath read/ }),
    ).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Close feature' }))
    // Back to the part's details it replaced (D-28).
    expect(partDetails()).toBeInTheDocument()
    expect(orangeRegions()).toEqual([])
  })

  it('takes the selected feature out of its folder on Delete, still selected; the folder is not removed while one is', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    openFolder()
    const expand = screen.queryByRole('button', { name: 'Expand Folder 1' })
    if (expand) {
      fireEvent.click(expand)
    }
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Pocket' }))
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(within(planTree()).queryByRole('button', { name: 'Pocket' })).toBeNull()
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    // Pinned nowhere now, Delete has nothing of it to take out, and the folder is not at hand.
    fireEvent.keyDown(window, { key: 'Delete' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }),
    ).toBeInTheDocument()
    // The feature put down, back at the folder: Delete asks to remove it.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(folderCard()).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  })

  it('only selects on a plan that can’t change: nothing pinned, no Pin to…', async () => {
    await openPage({ locked: true })
    openFolder()
    await click(2)
    expect(featureHeading(/^Pocket/)).toBeInTheDocument()
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    expect(feature().queryByRole('button', { name: /^Pin/ })).toBeNull()
    expect(feature().queryByRole('button', { name: 'Leave to Toolpath' })).toBeNull()
    expect(stub.handle!.held).toBeNull()
    expect(orangeRegions()).toEqual([2, 3])
  })

  it('stays selected when its folder goes, reading open', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    await click(2)
    expect(feature().getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Actions for Bracket' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete all setups' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all' }))
    await waitFor(() =>
      expect(screen.queryByRole('radio', { name: 'Make Folder 1 active' })).toBeNull(),
    )
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    expect(orangeRegions()).toEqual([2, 3])
  })

  it('is put down as the part moves to Review Plan, where it stands under the Not machined list; the list closes to the part’s details', async () => {
    await openPage()
    await click(3)
    showList()
    // The list takes the top, in the part's details' place; the section is below, at its prompt.
    expect(panel()).toBeInTheDocument()
    expect(partDetails()).toBeNull()
    expect(featurePrompt()).toBeInTheDocument()
    const column = featureSection().parentElement!.parentElement!
    expect(column.children).toHaveLength(2)
    expect(column.firstElementChild!.contains(panel())).toBe(true)
    // A row opened is its feature selected, its details below.
    fireEvent.click(row(/^Pocket/))
    expect(featureHeading(/^Pocket/)).toBeInTheDocument()
    expect(feature().getByRole('note', { name: 'Left out' })).toBeInTheDocument()
    // A click off the part puts the feature down, its row closed; the list stays open.
    clickOff()
    expect(panel()).toBeInTheDocument()
    expect(openRow()).toBeNull()
    expect(featurePrompt()).toBeInTheDocument()
    // Face 1 is machined, so not listed: a click on it selects it, the list still open.
    await click(1)
    expect(panel()).toBeInTheDocument()
    expect(viewer().selection).toEqual(['planned'])
    await expectWhere('Machined in Folder 1: open it')
    // The list closed, the part's details are back on top, the feature still selected.
    fireEvent.click(listButton())
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
    expect(partDetails()).toBeInTheDocument()
    expect(viewer().selection).toEqual(['planned'])
  })
})

describe('a part of a split assembly (part mode)', () => {
  const inAssembly = (id: string, count: number, state: object = PART.state) =>
    ({
      ...PART,
      id,
      name: id,
      assemblyId: 'a1',
      assemblyName: 'Frame',
      count,
      shapeCount: count,
      countOverride: null,
      stockBodiesTaken: 0,
      directionsVersion: 0,
      state,
    }) as unknown as PartSummary
  const BRACKET = inAssembly('p1', 4)
  const BOLT = inAssembly('bolt', 2)
  const SPACER = inAssembly('spacer', 0)
  const NUT = inAssembly('nut', 1, { kind: 'analyzing' })
  /** The page in part mode among `parts`, its moves to the assembly or another part recorded. */
  const opened: Array<string> = []
  const among = (parts: Array<PartSummary>): AssemblyContext => ({
    parts,
    onOpenAssembly: () => opened.push('assembly'),
    onOpenPart: (part) => opened.push(part.id),
  })
  const assemblyTree = () => document.querySelector<HTMLElement>('[data-assembly-tree]')
  const partRow = (id: string) =>
    assemblyTree()!.querySelector<HTMLElement>(`:scope > li > ul > [data-part-id="${id}"]`)!
  beforeEach(() => {
    opened.length = 0
  })

  it('keeps a part alone ×1 as it was but for its assembly above it, whose row shows its Defaults', async () => {
    await openPage()
    expect(viewer().stockPartId).toBeNull()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bracket')
    expect(screen.queryByRole('link')).toBeNull()
    // Its assembly at the root, the part's own tree in its place, its row the part's name.
    const root = within(assemblyTree()!).getByRole('button', { name: 'Bracket assembly' })
    expect(root).toHaveAttribute('aria-pressed', 'false')
    const own = document.querySelector<HTMLElement>('[data-plan-tree]')!
    expect(own.querySelector('[data-part-row] [data-tree-row]')!.textContent).toBe('Bracket')
    // Pressed: the assembly's Defaults in the right column; pressed again, gone.
    fireEvent.click(root)
    const card = within(screen.getByRole('region', { name: 'Bracket assembly details' }))
    expect(card.getByText('Assembly · 1 part')).toBeInTheDocument()
    expect(card.getByRole('heading', { name: 'Defaults' })).toBeInTheDocument()
    expect(root).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(root)
    expect(screen.queryByRole('region', { name: 'Bracket assembly details' })).toBeNull()
    atStage('review')
    expect(resultsTree()!.querySelector('[data-tree-row]')!.textContent).toBe('Bracket')
    // Nothing else is read for it.
    expect(stub.reports).toEqual([])
  })

  // The assembly's other parts ghosted round it are the Plan page's viewer's to draw
  // (`viewer/plan-canvas.test.tsx`): the page hands it only the part it is cut from.

  it('says its copies, with no link in the header: the tree’s root leads back', async () => {
    stub.assembly = among([BRACKET, BOLT])
    await openPage({ part: BRACKET })
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('p1×4')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('lists the assembly at the root and its parts, this one its own folders in its place', async () => {
    const failed = inAssembly('washer', 1, { kind: 'plan_failed', error: 'No setup reaches it.' })
    stub.assembly = among([BRACKET, BOLT, SPACER, failed])
    await openPage({ part: BRACKET })
    const root = screen.getByRole('button', { name: 'Frame' })
    expect(root).toHaveAttribute('aria-pressed', 'false')
    // The part open is its own tree, the folders and Ignore under it, its count on its row.
    const own = partRow('p1').querySelector<HTMLElement>('[data-plan-tree]')!
    expect(own).not.toBeNull()
    // Its stock and material beside its name, then its count.
    expect(own.querySelector('[data-part-row]')!.textContent).toMatch(/^p1.*×4$/)
    expect(screen.getByRole('button', { name: /^Ignore, / }).closest('[data-part-id]')).toBe(
      partRow('p1'),
    )
    // The others as rows, folded: their count and pipeline, a part counted 0 not made.
    expect(partRow('bolt').querySelector('[data-plan-tree]')).toBeNull()
    expect(partRow('bolt').textContent).toBe('bolt×2')
    expect(partRow('spacer').textContent).toBe('spacernot made')
    expect(
      partRow('washer').querySelector('[role="img"][aria-label="Calculation failed"]'),
    ).not.toBeNull()
    // In Review Plan, the part's results in its place.
    atStage('review')
    expect(partRow('p1').querySelector('[data-results-tree]')).not.toBeNull()
    expect(partRow('bolt').querySelector('[data-results-tree]')).toBeNull()
  })

  describe('drawn again only for what changes', () => {
    /** The viewer's props that changed between two of its draws, by name: for a failure's message. */
    const changedProps = (was: PartViewerProps, now: PartViewerProps) =>
      Object.keys({ ...was, ...now }).filter(
        (name) => was[name as keyof PartViewerProps] !== now[name as keyof PartViewerProps],
      )
    /** The page settled: every read landed and every effect run. */
    const settle = async () => {
      await waitFor(() => expect(viewer().partId).toBe('p1'))
      await act(async () => undefined)
    }

    it('does not draw the viewer again for a quote read again that changes nothing', async () => {
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET })
      await settle()
      const renders = stub.viewerRenders
      const was = viewer()
      // The quote read again: the part and its assembly as quote-detail hands them, the part a new
      // object of the same value, the assembly kept while its parts read the same.
      showPart(structuredClone(shown.part))
      await act(async () => undefined)
      expect(changedProps(was, viewer())).toEqual([])
      expect(stub.viewerRenders).toBe(renders)
    })

    it('does not draw the viewer again for a plan edit it does not show', async () => {
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET })
      await settle()
      const renders = stub.viewerRenders
      const was = viewer()
      // A folder renamed: the tree says it, the model does not.
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Rename Folder 1' }))
      const field = within(planTree()).getByRole('textbox', { name: 'Rename Folder 1' })
      fireEvent.change(field, { target: { value: 'Top' } })
      fireEvent.blur(field)
      await waitFor(() => expect(within(planTree()).getByText('Top')).toBeInTheDocument())
      expect(changedProps(was, viewer())).toEqual([])
      expect(stub.viewerRenders).toBe(renders)
    })

    it('keeps the assembly’s tree as the part’s plan is read, its row saying so', async () => {
      stub.assembly = among([BRACKET, BOLT])
      let land: (draft: PlanDraft) => void = () => undefined
      stub.server = draftOf()
      stub.draftRead = new Promise<PlanDraft>((resolve) => {
        land = resolve
      })
      stub.plan = PLAN
      render(page(false, BRACKET))
      const tree = assemblyTree()!
      // The part's row, pressed, with the wait beneath it: in its place among its parts.
      expect(partRow('p1').querySelector('[aria-pressed="true"]')!.textContent).toBe('p1')
      expect(within(partRow('p1')).getByRole('status', { name: 'Loading' })).toBeInTheDocument()
      await act(async () => land(draftOf()))
      await waitFor(() => expect(partRow('p1').querySelector('[data-plan-tree]')).not.toBeNull())
      // The same tree, not one drawn afresh.
      expect(assemblyTree()).toBe(tree)
      expect(within(partRow('p1')).queryByRole('status', { name: 'Loading' })).toBeNull()
    })
  })

  describe('edits held across its parts', () => {
    const KEPT = { ...planOfFolders([]), done: [3], doneKernel: 'k1' }
    beforeEach(() => writePlanEdits('bolt', { version: 1, intent: KEPT }))
    afterEach(() => clearPlanEdits('bolt'))

    it('marks another part holding edits, and applies them with none held here', async () => {
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET })
      await waitFor(() =>
        expect(
          partRow('bolt').querySelector('[role="img"][aria-label="Changes not applied"]'),
        ).not.toBeNull(),
      )
      // Nothing held here: nothing to discard, but Apply sends the bolt's.
      expect(discardButton()).toBeDisabled()
      fireEvent.click(applyButton())
      await waitFor(() => expect(stub.together).toHaveBeenCalledOnce())
      const [id, parts] = stub.together.mock.calls[0]!
      expect(id).toBe('a1')
      expect(parts.map((each) => each.partId)).toEqual(['bolt'])
      expect(parts[0]).toMatchObject(KEPT)
      await waitFor(() => expect(readPlanEdits('bolt')).toBeNull())
      // Applied, nothing says so.
      expect(screen.queryByText('Changes applied.')).toBeNull()
      expect(messages()).toBe('')
      expect(stub.onChanged).toHaveBeenCalled()
    })

    it('sends this part’s edits with the others’, in the one write', async () => {
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET })
      await ignorePocket()
      expect(discardButton()).not.toBeDisabled()
      fireEvent.click(applyButton())
      await waitFor(() => expect(stub.together).toHaveBeenCalledOnce())
      expect(stub.together.mock.calls[0]![1].map((each) => each.partId)).toEqual(['p1', 'bolt'])
    })

    it('says a refusal and marks the part it names, the edits kept', async () => {
      stub.together.mockRejectedValueOnce(
        new ApiError('bolt: Pick a stock.', 400, { error: 'stock', partId: 'bolt' }),
      )
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET })
      await waitFor(() => expect(applyButton()).not.toBeDisabled())
      fireEvent.click(applyButton())
      // Said in the page's messages, at once, Apply pointing at it.
      await waitFor(() =>
        expect(messageAlerts().map((alert) => alert.textContent)).toEqual(['bolt: Pick a stock.']),
      )
      expect(applyButton().getAttribute('aria-describedby')).toContain('plan-messages')
      expect(partRow('bolt')).toHaveAttribute('data-refused')
      expect(readPlanEdits('bolt')).not.toBeNull()
    })

    it('says where another part kept the assembly in Plan Part, the edits applied', async () => {
      stub.together.mockImplementationOnce(async () => ({
        stage: 'setup',
        parts: [],
        blocked: { partId: 'nut', message: 'nut: Toolpath let this part go.' },
      }))
      stub.assembly = among([BRACKET, BOLT, NUT])
      await openPage({ part: BRACKET })
      await waitFor(() => expect(applyButton()).not.toBeDisabled())
      fireEvent.click(applyButton())
      // Said as it stands, naming the part, and not that anything was applied.
      await waitFor(() =>
        expect(messageAlerts().map((alert) => alert.textContent)).toEqual([
          'The assembly stays in Plan Part: nut: Toolpath let this part go.',
        ]),
      )
      expect(screen.queryByText(/Changes applied/)).toBeNull()
    })

    /** Apply, which the nut keeps in Plan Part: said, and Review greyed for it, as `reason`. */
    const keptByNut = async (nut = NUT, reason = 'nut keeps the assembly in Plan Part') => {
      stub.together.mockImplementationOnce(async (_id, parts) => ({
        stage: 'setup',
        parts: parts.map((each) => ({ ...each, editedAt: null, changed: true })),
        blocked: { partId: 'nut', message: 'nut: Toolpath let this part go.' },
      }))
      // This part's edits alone, so nothing is held once they are in.
      clearPlanEdits('bolt')
      stub.assembly = among([BRACKET, BOLT, nut])
      await openPage({ part: BRACKET })
      await ignorePocket()
      fireEvent.click(applyButton())
      await waitFor(() =>
        expect(messages()).toBe('The assembly stays in Plan Part: nut: Toolpath let this part go.'),
      )
      await waitFor(() => expect(reviewButton()).toBeInTheDocument())
      await expectGreyed(reviewButton()!, reason)
    }

    it('names a part whose name leaves Review’s reason short, and no other', async () => {
      const long = { ...NUT, name: 'Hex nut M8, zinc-plated, from the fastener kit' }
      await keptByNut(long, 'Another part keeps the assembly in Plan Part')
    })

    it('says so no more once the part that kept it changes, and offers Review again', async () => {
      await keptByNut()
      stub.assembly = among([BRACKET, BOLT, { ...NUT, state: PART.state }])
      showPart(BRACKET)
      await waitFor(() => expect(messages()).toBe(''))
      expect(reviewButton()).not.toBeDisabled()
      // Nor again, should the part come back to the state it had.
      stub.assembly = among([BRACKET, BOLT, NUT])
      showPart(BRACKET)
      expect(messages()).toBe('')
    })

    it('says so no more once the part that kept it is not made', async () => {
      await keptByNut()
      stub.assembly = among([BRACKET, BOLT, { ...NUT, unmarked: true }])
      showPart(BRACKET)
      await waitFor(() => expect(messages()).toBe(''))
      expect(reviewButton()).not.toBeDisabled()
    })

    /** Plan `partId` as saved, its stock body 1 of its file kept for it, not yet applied. */
    const keepBody = (partId: string) => {
      const { setups, mayAddSetups, done, doneKernel, inputs } = draftOf()
      const stock = { policy: { mode: 'body', bodyIndex: 1, shapeIndex: 1 }, profileId: null }
      writePlanEdits(partId, {
        version: 1,
        intent: { setups, mayAddSetups, done, doneKernel, inputs: { ...inputs, stock } },
      } as Parameters<typeof writePlanEdits>[1])
      return stock
    }

    it('offers Apply for a stock body held with nothing else, and sends it with the plan', async () => {
      clearPlanEdits('bolt')
      const stock = keepBody('p1')
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET })
      await waitFor(() => expect(applyButton()).not.toBeDisabled())
      expect(discardButton()).not.toBeDisabled()
      expect(reviewButton()).toBeNull()
      fireEvent.click(applyButton())
      await waitFor(() => expect(stub.together).toHaveBeenCalledOnce())
      expect(stub.together.mock.calls[0]![1]).toEqual([
        expect.objectContaining({
          partId: 'p1',
          setups: draftOf().setups,
          inputs: expect.objectContaining({ stock }),
          version: 1,
        }),
      ])
      clearPlanEdits('p1')
    })

    it('marks another part holding a stock body, and sends its plan with these', async () => {
      clearPlanEdits('bolt')
      const stock = keepBody('bolt')
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET })
      await waitFor(() =>
        expect(
          partRow('bolt').querySelector('[role="img"][aria-label="Changes not applied"]'),
        ).not.toBeNull(),
      )
      fireEvent.click(applyButton())
      await waitFor(() => expect(stub.together).toHaveBeenCalledOnce())
      expect(stub.together.mock.calls[0]![1]).toEqual([
        expect.objectContaining({ partId: 'bolt', inputs: expect.objectContaining({ stock }) }),
      ])
    })

    it('applies a part alone’s stock body by its own Apply', async () => {
      clearPlanEdits('bolt')
      keepBody('p1')
      await openPage()
      const was = stub.server!.version
      await waitFor(() => expect(applyButton()).not.toBeDisabled())
      fireEvent.click(applyButton())
      await waitFor(() => expect(stub.server!.version).toBe(was + 1))
      expect(stub.together).not.toHaveBeenCalled()
      clearPlanEdits('p1')
    })

    it('leaves a part alone ×1 to its own Apply, never the assembly’s', async () => {
      await openPage()
      expect(applyShown()).toBeNull()
      expect(reviewButton()).toBeInTheDocument()
      expect(stub.together).not.toHaveBeenCalled()
    })
  })

  describe('its stock body', () => {
    const BODIES: Array<AssemblyBody> = [
      {
        index: 0,
        name: 'p1',
        shapeIndex: 0,
        partId: 'p1',
        marked: true,
        made: true,
        ownPartId: 'p1',
        stockFor: [],
        placements: [],
        meshStatus: null,
        meshJobId: null,
      },
      {
        index: 1,
        name: 'Blank',
        shapeIndex: 1,
        partId: 'bolt',
        marked: true,
        made: true,
        ownPartId: 'bolt',
        stockFor: [],
        placements: [],
        meshStatus: null,
        meshJobId: null,
      },
    ]
    const BODY = { mode: 'body', bodyIndex: 1, shapeIndex: 1 } as const
    /** The bracket's plan as saved, cut from the bolt's body. */
    const cutDraft = (): PlanDraft => ({
      ...draftOf(),
      inputs: { ...draftOf().inputs, stock: { policy: BODY, profileId: null } },
    })
    const FLAT: StockProfileSummary = {
      id: 'flat',
      name: 'Shop bar',
      units: 'in',
      settings: defaultStock(),
    }
    const picker = () => screen.queryByRole('combobox', { name: 'Body' })
    const stockSection = () =>
      within(partDetails('p1')!).getByRole('button', { name: /^Material & stock/ })
    /** The bracket open in Plan Part, its row pressed for its details (D-28), its stock editor open. */
    const editing = async (draft: PlanDraft = draftOf()) => {
      stub.bodies = BODIES
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET, draft, estimate: ESTIMATE })
      showPartDetails('p1')
      await waitFor(() => expect(partDetails('p1')).not.toBeNull())
      const details = openedPartDetails('p1')
      fireEvent.click(await details.findByRole('button', { name: 'Edit' }))
      return details
    }
    const chooseMode = async (details: ReturnType<typeof openedPartDetails>, mode: string) => {
      await userEvent.click(details.getByRole('combobox', { name: 'Mode' }))
      await userEvent.click(await screen.findByRole('option', { name: mode }))
    }
    /** The stock the assembly's Apply sent for the bracket. */
    const appliedStock = async () => {
      fireEvent.click(applyButton())
      await waitFor(() => expect(stub.together).toHaveBeenCalledOnce())
      return stub.together.mock.calls[0]![1].find((each) => each.partId === 'p1')?.inputs.stock
    }

    it('names the body it is cut from, and offers From body in Plan Part, its picker in place of the inputs', async () => {
      stub.bodies = BODIES
      stub.assembly = among([BRACKET, BOLT])
      await openPage({
        part: BRACKET,
        draft: cutDraft(),
        estimate: {
          ...ESTIMATE,
          stock: { ...ESTIMATE.stock, policy: BODY },
        },
      })
      showPartDetails('p1')
      await waitFor(() => expect(partDetails('p1')).not.toBeNull())
      const details = openedPartDetails('p1')
      await waitFor(() => expect(details.getByText('Cut from Blank')).toBeInTheDocument())
      await waitFor(() => expect(viewer().stockPartId).toBe('bolt'))
      fireEvent.click(await details.findByRole('button', { name: 'Edit' }))
      expect(details.getByRole('combobox', { name: 'Mode' })).toHaveTextContent('From body')
      await waitFor(() => expect(picker()).toHaveTextContent('Blank'))
      expect(details.queryByText(/^Stock settings/)).toBeNull()
      atStage('review')
      expect(picker()).toBeNull()
    })

    it('holds a body picked in the draft, written by nothing until Apply sends it', async () => {
      const details = await editing()
      expect(picker()).toBeNull()
      expect(details.getByText(/^Stock settings/)).toBeInTheDocument()
      await chooseMode(details, 'From body')
      expect(details.queryByText(/^Stock settings/)).toBeNull()
      await userEvent.click(picker()!)
      await userEvent.click(await screen.findByRole('option', { name: /^Blank/ }))
      // Held: Apply is offered, nothing more said of it.
      await waitFor(() => expect(applyButton()).toBeInTheDocument())
      expect(details.queryByText(/^Stock changed/)).toBeNull()
      fireEvent.click(details.getByRole('button', { name: 'Done' }))
      expect(details.getByText('Cut from Blank')).toBeInTheDocument()
      expect(stub.together).not.toHaveBeenCalled()
      expect(await appliedStock()).toEqual({ policy: BODY, profileId: null })
    })

    it('leaves the stock as it was where From body is left with no body picked', async () => {
      const details = await editing()
      await chooseMode(details, 'From body')
      await chooseMode(details, 'Automatic')
      expect(picker()).toBeNull()
      expect(details.getByRole('combobox', { name: 'Mode' })).toHaveTextContent('Automatic')
      expect(details.queryByText(/^Stock changed/)).toBeNull()
    })

    it('holds the default profile stock a new part takes, switched from a body to Automatic', async () => {
      stub.stockProfiles = [FLAT]
      const details = await editing(cutDraft())
      await chooseMode(details, 'Automatic')
      expect(picker()).toBeNull()
      await waitFor(() => expect(details.getAllByText('Shop bar').length).toBeGreaterThan(0))
      expect(await appliedStock()).toEqual({ policy: defaultStock(), profileId: 'flat' })
    })

    it('shows Automatic, not From body, switched from a body before the stock profiles are read', async () => {
      const details = await editing(cutDraft())
      await chooseMode(details, 'Automatic')
      expect(details.getByRole('combobox', { name: 'Mode' })).toHaveTextContent('Automatic')
      expect(picker()).toBeNull()
      expect(details.getByText('Choose stock settings.')).toBeInTheDocument()
      expect(details.getByText(/^Stock settings/)).toBeInTheDocument()
    })

    it('lets go of an Automatic that made no stock as From body is chosen again, the body held standing', async () => {
      const details = await editing()
      await chooseMode(details, 'From body')
      await userEvent.click(picker()!)
      await userEvent.click(await screen.findByRole('option', { name: /^Blank/ }))
      await chooseMode(details, 'Automatic')
      expect(details.getByText('Choose stock settings.')).toBeInTheDocument()
      await expectGreyed(applyButton(), 'Fix the stock first')
      await chooseMode(details, 'From body')
      expect(details.queryByRole('alert')).toBeNull()
      expect(picker()).toHaveTextContent('Blank')
      await waitFor(() => expect(applyButton()).not.toBeDisabled())
    })

    it('shows Automatic chosen again after From body, the body still held', async () => {
      const details = await editing(cutDraft())
      await chooseMode(details, 'Automatic')
      await chooseMode(details, 'From body')
      await chooseMode(details, 'Automatic')
      expect(details.getByRole('combobox', { name: 'Mode' })).toHaveTextContent('Automatic')
      expect(picker()).toBeNull()
      expect(details.getByText('Choose stock settings.')).toBeInTheDocument()
    })

    it('holds a fixed box with its inputs, switched from a body to Fixed Box', async () => {
      const details = await editing(cutDraft())
      await chooseMode(details, 'Fixed Box')
      expect(picker()).toBeNull()
      expect(details.getByLabelText(/^X/)).toBeInTheDocument()
      expect((await appliedStock())?.policy).toMatchObject({ mode: 'fixedBox' })
    })

    it('opens the section at an Apply refused for the stock', async () => {
      localStorage.setItem('toolpath.fold.summary.stock', 'closed')
      stub.together.mockRejectedValueOnce(
        new ApiError('That body is already the stock for bolt.', 409, {
          error: 'stock_body_taken',
          field: 'stock',
          partId: 'p1',
        }),
      )
      // The body held, kept from before a reload: restored onto the plan as saved.
      const { setups, mayAddSetups, done, doneKernel } = draftOf()
      writePlanEdits('p1', {
        version: 1,
        intent: { setups, mayAddSetups, done, doneKernel, inputs: cutDraft().inputs },
      })
      stub.bodies = BODIES
      stub.assembly = among([BRACKET, BOLT])
      await openPage({ part: BRACKET, estimate: ESTIMATE })
      showPartDetails('p1')
      await waitFor(() => expect(partDetails('p1')).not.toBeNull())
      openedPartDetails('p1')
      expect(stockSection()).toHaveAttribute('aria-expanded', 'false')
      // Folded, its line names the body held.
      await waitFor(() => expect(stockSection().parentElement).toHaveTextContent('Cut from Blank'))
      await waitFor(() => expect(applyButton()).not.toBeDisabled())
      fireEvent.click(applyButton())
      expect(
        await screen.findByText('That body is already the stock for bolt.'),
      ).toBeInTheDocument()
      await waitFor(() => expect(stockSection()).toHaveAttribute('aria-expanded', 'true'))
      clearPlanEdits('p1')
      localStorage.clear()
    })

    it('is not offered to a part alone ×1', async () => {
      stub.bodies = BODIES
      await openPage({ estimate: ESTIMATE })
      showPartDetails()
      await waitFor(() => expect(partDetails()).not.toBeNull())
      const details = openedPartDetails()
      fireEvent.click(await details.findByRole('button', { name: 'Edit' }))
      await userEvent.click(details.getByRole('combobox', { name: 'Mode' }))
      expect(await screen.findByRole('option', { name: 'Automatic' })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: 'From body' })).toBeNull()
      expect(picker()).toBeNull()
    })
  })

  it('opens another part, or the assembly, from the tree', async () => {
    stub.assembly = among([BRACKET, BOLT])
    await openPage({ part: BRACKET })
    fireEvent.click(partRow('bolt').querySelector('button')!)
    fireEvent.click(screen.getByRole('button', { name: 'Frame' }))
    expect(opened).toEqual(['bolt', 'assembly'])
  })

  it('keeps every plan tool on the part: the viewer is handed what a part alone is', async () => {
    const handed = () =>
      Object.entries(viewer())
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key)
        .sort()
    const alone = await openPage({ part: BRACKET })
    const tools = handed()
    alone.unmount()
    stub.assembly = among([BRACKET, BOLT])
    await openPage({ part: BRACKET })
    expect(viewer().partId).toBe('p1')
    expect(viewer().onPickFeature).toBeTypeOf('function')
    expect(handed()).toEqual(tools)
  })

  it('hands the viewer the part’s feature sheets, for the toolbar’s Threads', async () => {
    const threaded = {
      hole1: { kind: 'Hole', threading: { basicDiameter: 8, threadPitch: 1.25 } },
    } as unknown as FeatureSheets
    stub.sheets = threaded
    await openPage({ part: BRACKET })
    await waitFor(() => expect(viewer().sheets).toEqual({ status: 'ready', value: threaded }))
  })
})

describe('features nothing machines', () => {
  const NO_TOOL = 'No tool can cut that feature, so a pin machines nothing.'
  const feature = () => within(featureSection())
  /** Sheets saying what nothing machines: geometry that is invalid, or that no tool cuts. */
  const flagged = (sheets: Record<string, { invalidGeometry?: true; unplannable?: true }>) =>
    sheets as unknown as FeatureSheets

  it('leaves a feature whose geometry is invalid out of the part the page and viewer read, putting it down', async () => {
    let answer!: (read: { sheets: FeatureSheets }) => void
    stub.sheetsRead = new Promise((resolve) => {
      answer = resolve
    })
    await openPage()
    expect(viewer().withoutFeatures).toEqual([])
    await clickPart(pick(4))
    expect(featureHeading(/^Open pocket/)).toBeInTheDocument()
    expect(orangeRegions()).toEqual([4])
    await act(async () =>
      answer({ sheets: flagged({ slot: { invalidGeometry: true, unplannable: true } }) }),
    )
    expect(viewer().withoutFeatures).toEqual(['slot'])
    // Put down, back to the part's details it replaced (D-28).
    expect(partDetails()).toBeInTheDocument()
    expect(orangeRegions()).toEqual([])
  })

  it('stages nothing for an Adopt click on a feature no tool cuts, and says so: nothing pinned or held', async () => {
    stub.sheets = flagged({ c0ffee: { unplannable: true } })
    await openPage()
    openFolder()
    await clickPart(pick(2))
    const adopt = within(screen.getByRole('group', { name: 'Adopt' }))
    // The pocket is read from +Z: the box says why it can't be pinned, not that nothing reads it.
    expect(adopt.getByText(NO_TOOL)).toBeInTheDocument()
    expect(adopt.queryByText(/^No feature reads/)).toBeNull()
    expect(adopt.getByText('No features selected yet.')).toBeInTheDocument()
    expect(footerButton('Confirm')).toBeDisabled()
    expect(orangeRegions()).toEqual([])
    expectNothingHeld()
  })

  it('keeps the card open on a Confirm refused, saying why: a feature staged before Toolpath said no tool cuts it', async () => {
    let answer!: (read: { sheets: FeatureSheets }) => void
    stub.sheetsRead = new Promise((resolve) => {
      answer = resolve
    })
    await openPage()
    openFolder()
    await clickPart(pick(2))
    expect(
      within(screen.getByRole('group', { name: 'Adopt' })).getByText(staged('add', 'Pocket')),
    ).toBeInTheDocument()
    await act(async () => answer({ sheets: flagged({ c0ffee: { unplannable: true } }) }))
    expect(footerButton('Confirm')).not.toBeDisabled()
    expect(screen.queryByText(NO_TOOL)).toBeNull()
    fireEvent.click(footerButton('Confirm'))
    expect(await screen.findByText(NO_TOOL)).toBeInTheDocument()
    // The card stays open, what was staged kept.
    expect(screen.getByRole('region', { name: 'Folder 1 details' })).toBeInTheDocument()
    expect(
      within(screen.getByRole('group', { name: 'Adopt' })).getByText(staged('add', 'Pocket')),
    ).toBeInTheDocument()
    expect(footerButton('Confirm')).not.toBeDisabled()
    expectNothingHeld()
  })

  it('offers no reading no tool cuts to Adopt: a click takes the one that can be cut, asking nothing', async () => {
    stub.sheets = flagged({ floor: { unplannable: true } })
    await openPage()
    openFolder()
    // Region 3 is the pocket's and the floor's: the floor can't be cut, so there is no choice.
    await clickPart(pick(3))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(
      within(screen.getByRole('group', { name: 'Adopt' })).getByText(staged('add', 'Pocket')),
    ).toBeInTheDocument()
    fireEvent.click(footerButton('Confirm'))
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
  })

  it('offers no folder in Pin to… for a feature no tool cuts; one pinned already is let go from its row', async () => {
    stub.sheets = flagged({ c0ffee: { unplannable: true }, slot: { unplannable: true } })
    await openPage({ draft: draftOf(['c0ffee']) })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Take Pocket out/ }))
    await clickPart(pick(2))
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    fireEvent.click(feature().getByRole('button', { name: /^Pin to/ }))
    expect(await screen.findByRole('menuitem', { name: /No tool can cut it/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    // And Adopt doesn't stage it: no feature read from +Z can be pinned there.
    openFolder()
    await clickPart(pick(2))
    expect(
      within(screen.getByRole('group', { name: 'Adopt' })).getByText('No features selected yet.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('offers only folders facing the feature’s way in Pin to…, never a new folder (D-33)', async () => {
    await openPage()
    // The slot is read from +X, which no folder faces: Pin to… says so, and adds nothing.
    await clickPart(pick(4))
    fireEvent.click(feature().getByRole('button', { name: /^Pin to/ }))
    expect(
      await screen.findByRole('menuitem', { name: /No setup reaches \+X/ }),
    ).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    // The pocket is read from +Z: Pin to Folder 1 pins it at once, taking over (D-19, D-33).
    await clickPart(pick(2))
    fireEvent.click(feature().getByRole('button', { name: /^Pin to/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Pin to Folder 1/ }))
    expect(feature().getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
    expect(pinnedRegions()).toEqual(expect.arrayContaining([2, 3]))
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
  })

  describe('as a direction’s analysis brings new sheets', () => {
    const analyzedMore = (sheets: FeatureSheets) => {
      stub.sheets = sheets
      showPart({ ...PART, directionsVersion: 1 })
    }

    it('applies both rules to what the new sheets flag', async () => {
      await openPage()
      expect(viewer().withoutFeatures).toEqual([])
      await act(async () =>
        analyzedMore(
          flagged({
            floor: { invalidGeometry: true, unplannable: true },
            slot: { unplannable: true },
          }),
        ),
      )
      await waitFor(() => expect(viewer().withoutFeatures).toEqual(['floor']))
      await clickPart(pick(4))
      expect(featureHeading(/^Open pocket/)).toBeInTheDocument()
      fireEvent.click(feature().getByRole('button', { name: /^Pin to/ }))
      expect(
        await screen.findByRole('menuitem', { name: /No tool can cut it/ }),
      ).toBeInTheDocument()
    })

    it('holds what the sheets in hand flag until the new ones are in', async () => {
      stub.sheets = flagged({ slot: { invalidGeometry: true, unplannable: true } })
      await openPage()
      const left = viewer().withoutFeatures
      expect(left).toEqual(['slot'])
      let answer!: (read: { sheets: FeatureSheets }) => void
      stub.sheetsRead = new Promise((resolve) => {
        answer = resolve
      })
      await act(async () => analyzedMore(stub.sheets))
      // The very list: the viewer's model isn't rebuilt with the feature back in it.
      expect(viewer().withoutFeatures).toBe(left)
      await act(async () =>
        answer({
          sheets: flagged({
            slot: { invalidGeometry: true, unplannable: true },
            floor: { invalidGeometry: true, unplannable: true },
          }),
        }),
      )
      expect(viewer().withoutFeatures).toEqual(['slot', 'floor'])
    })
  })

  describe('a pin on a feature whose geometry is invalid', () => {
    const INVALID = { invalidGeometry: true, unplannable: true } as const

    it('goes from the draft as the sheets flag it, said by name, Apply taking it out', async () => {
      // A report and a pin may spell a tag in any case; a sheet's key is lower-cased.
      stub.sheets = flagged({ c0ffee: INVALID })
      await openPage({ draft: draftOf(['C0fFeE']), count: 4 })
      await waitFor(() => expect(pinnedRegions()).not.toContain(2))
      // Nothing is written over the part in Plan Part (D-45): its folder's row says what went.
      expect(messages()).toBe('')
      expect(changedNote('f1')).toBe('Pocket unpinned: invalid geometry')
      expect(screen.queryByRole('button', { name: /^Feature\b/ })).toBeNull()
      await clickApply()
      expect(foldersOf(stub.server)[0]?.features).toEqual([])
    })

    it('names every feature that went, and leaves the rest pinned', async () => {
      stub.sheets = flagged({ c0ffee: INVALID, slot: INVALID })
      await openPage({ draft: draftOf(['c0ffee', 'planned', 'slot']), count: 4 })
      await waitFor(() => expect(pinnedRegions()).not.toContain(2))
      expect(pinnedRegions()).not.toContain(4)
      // Nothing is written over the part in Plan Part (D-45): its folder's row names both.
      expect(messages()).toBe('')
      expect(changedNote('f1')).toBe('Pocket, Open pocket unpinned: invalid geometry')
      await clickApply()
      expect(foldersOf(stub.server)[0]?.features).toEqual(['planned'])
    })

    it('stays while the sheets are loading, and goes when they say so', async () => {
      let answer!: (read: { sheets: FeatureSheets }) => void
      stub.sheetsRead = new Promise((resolve) => {
        answer = resolve
      })
      await openPage({ draft: draftOf(['c0ffee']) })
      expect(pinnedRegions()).toContain(2)
      expectNothingHeld()
      await act(async () => answer({ sheets: flagged({ c0ffee: INVALID }) }))
      await waitFor(() => expect(pinnedRegions()).not.toContain(2))
    })

    it('stays where the sheets can’t be read', async () => {
      let fail!: (error: Error) => void
      stub.sheetsRead = new Promise((_, reject) => {
        fail = reject
      })
      await openPage({ draft: draftOf(['c0ffee']) })
      await act(async () => fail(new Error('down')))
      expect(pinnedRegions()).toContain(2)
      expectNothingHeld()
    })

    it('stays where a sheet flags it only as no tool cutting it', async () => {
      stub.sheets = flagged({ c0ffee: { unplannable: true }, slot: INVALID })
      await openPage({ draft: draftOf(['c0ffee']) })
      expect(pinnedRegions()).toContain(2)
      expectNothingHeld()
    })

    it('stays in Review Plan, which edits nothing, and goes in Plan Part', async () => {
      stub.sheets = flagged({ c0ffee: INVALID })
      await openPage({ draft: draftOf(['c0ffee']), stage: 'review', count: 4 })
      expect(messages()).not.toMatch(/unpinned/)
      atStage('setup')
      await waitFor(() => expect(applyButton()).toBeInTheDocument())
      expect(pinnedRegions()).not.toContain(2)
      // Nothing is written over the part in Plan Part (D-45).
      expect(messages()).toBe('')
    })

    it('stays on a locked plan', async () => {
      stub.sheets = flagged({ c0ffee: INVALID })
      await openPage({ draft: draftOf(['c0ffee']), locked: true, count: 4 })
      expect(messages()).not.toMatch(/unpinned/)
      expect(applyShown()).toBeNull()
    })

    it('comes back with Undo, which is not taken from the person again', async () => {
      stub.sheets = flagged({ c0ffee: INVALID })
      await openPage({ draft: draftOf(['c0ffee']), count: 4 })
      await waitFor(() => expect(applyButton()).toBeInTheDocument())
      expect(changedNote('f1')).toMatch(/unpinned: invalid geometry$/)
      fireEvent.click(undoButton())
      // Undone, the mark goes with it.
      expect(changedNote('f1')).toBeNull()
      await waitFor(() => expectNothingHeld())
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
      expectNothingHeld()
      expect(redoButton()).not.toBeDisabled()
      expect(undoButton()).toBeDisabled()
    })
  })

  it('lists what only an invalid feature held as bare faces, as any face no feature includes', async () => {
    stub.sheets = flagged({ c0ffee: { invalidGeometry: true, unplannable: true } })
    // The pocket alone held faces 2 and 5, and 3 with the floor.
    stub.model = {
      ...MODEL,
      features: MODEL.features.map((each) =>
        each.tag === 'c0ffee' ? { ...each, regionIdxs: [2, 3, 5] } : each,
      ),
    }
    await openList({ count: 4 })
    expect(rows().map((each) => each.textContent)).toEqual([
      expect.stringMatching(/^Face/),
      expect.stringMatching(/^Open pocket/),
      expect.stringMatching(/^Face 5/),
      expect.stringMatching(/^Face 2/),
    ])
  })
})

describe('region plans: the folder card (click map)', () => {
  const twoFolders = (f1: Array<string> = []): PlanDraft => ({
    ...draftOf(f1),
    ...planOfFolders([
      ...foldersOf(draftOf(f1)),
      { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
    ]),
  })
  const mode = (name: 'Adopt' | 'Create/Edit') =>
    fireEvent.click(screen.getByRole('button', { name }))
  const box = (name: 'Adopt' | 'Create/Edit' | 'Editing') =>
    within(screen.getByRole('group', { name }))
  const card = (name = 'Folder 1') => screen.queryByRole('region', { name: `${name} details` })
  /** Face 5, otherwise in no feature, read as a wall from +Z: Folder 1 reaches it, holding nothing of it. */
  const readFiveFromUp = () => {
    stub.model = {
      ...MODEL,
      features: [
        ...MODEL.features,
        { tag: 'rim', featureType: 'wall', regionIdxs: [5], machiningDirection: up },
      ],
    }
  }
  /** Folder 1's rows shown: an active folder's are already. */
  const expandFolder1 = () => {
    const expand = within(planTree()).queryByRole('button', { name: 'Expand Folder 1' })
    if (expand) {
      fireEvent.click(expand)
    }
  }

  it('says in the Adopt box what Confirm also takes, and where +Z can’t reach a region (D-41, D-70)', async () => {
    await openPage({ draft: draftOf(['floor']), count: 3 })
    openFolder()
    // No feature reads region 5 from +Z: gray, nothing lit, nothing staged, and said.
    expect(paintOf(5)).toEqual({ region: 5, color: OTHER_FOLDER_COLOR, weight: 0.75 })
    act(() => viewer().onHoverFeature?.(pick(5)))
    expect(hoverLit()).toEqual([])
    await clickPart(pick(5))
    expect(screen.getByText('Not accessible from this direction.')).toBeInTheDocument()
    expect(box('Adopt').queryByText(/^No feature reads/)).toBeNull()
    expect(footerButton('Confirm')).toBeDisabled()
    // The pocket covers the floor this folder holds: its regions stay here, in the pocket, so
    // nothing is said (D-76).
    await clickPart(pick(2))
    expect(box('Adopt').getByText(staged('add', 'Pocket'))).toBeInTheDocument()
    expect(box('Adopt').queryByText(/leaves/)).toBeNull()
    expect(box('Adopt').queryByText(/^No feature reads/)).toBeNull()
    // The floor itself, held here, is staged for removal: hatched orange (D-37).
    await clickPart(pick(3))
    const popup = within(screen.getByRole('menu', { name: 'Region 3 is in 2 features' }))
    fireEvent.click(popup.getByRole('menuitem', { name: /^Face/ }))
    expect(box('Adopt').getByText(staged('remove', 'Face'))).toBeInTheDocument()
    expect(hatchedOrange()).toEqual([])
    fireEvent.click(footerButton('Confirm'))
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
  })

  it('asks the viewer for the faces that touch wherever an edit can cut a feature, Review Plan too', async () => {
    const { unmount } = await openPage({ draft: draftOf(['c0ffee']) })
    expect(viewer().onFaceGraph).toBeInstanceOf(Function)
    atStage('review')
    expect(viewer().onFaceGraph).toBeInstanceOf(Function)
    unmount()
    await openPage({ draft: draftOf(['c0ffee']), locked: true })
    expect(viewer().onFaceGraph).toBeUndefined()
  })

  it('collects regions in Create/Edit, says what Create feature takes, and makes one custom feature (workflow 4)', async () => {
    readFiveFromUp()
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    openFolder()
    mode('Create/Edit')
    expect(footerButton('Create feature')).toBeDisabled()
    // A region no feature here holds starts a selection; then a held one joins it, not opens it.
    await clickPart(pick(5))
    await clickPart(pick(2))
    expect(
      box('Create/Edit')
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 2', 'Region 5'])
    expect(box('Create/Edit').getByText('Pocket loses 1 region')).toBeInTheDocument()
    expect(orangeRegions()).toEqual([2, 5])
    // No question afterwards (D-41): Create feature makes it.
    fireEvent.click(footerButton('Create feature'))
    expect(screen.queryByRole('group', { name: 'Already pinned' })).toBeNull()
    expandFolder1()
    expect(within(planTree()).getByText('Custom features')).toBeInTheDocument()
    // What's left of the pocket is exactly the floor, so named for it; the new one for its nearest
    // reading from +Z (D-25, D-83).
    expect(within(planTree()).getByRole('button', { name: 'Face (custom)' })).toBeInTheDocument()
    expect(within(planTree()).getByRole('button', { name: 'Pocket (custom)' })).toBeInTheDocument()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toEqual([
      { regions: [3], preparationId: 'prep-1' },
      { regions: [2, 5], preparationId: 'prep-1' },
    ])
  })

  it('opens a held feature for editing on a Create/Edit click with nothing selected (D-9); Save removes it emptied', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    openFolder()
    mode('Create/Edit')
    act(() => viewer().onHoverFeature?.(pick(2)))
    // Hover lights what the click takes: the whole feature it opens.
    expect(hoverLit()).toEqual([2, 3])
    await clickPart(pick(2))
    expect(box('Editing').getByText('Editing Pocket')).toBeInTheDocument()
    await clickPart(pick(2))
    await clickPart(pick(3))
    // Both clicked out: staged to come out, bare with no hatch (D-63) — 2 lit only by the pointer.
    expect(orangeRegions()).toEqual([])
    expect(paintOf(3)).toBeUndefined()
    expect(hatchedOrange()).toEqual([])
    // Editing's footer is always live (D-32).
    fireEvent.click(footerButton('Save, removing the feature'))
    // It closes the card, as every Confirm does (D-87).
    expect(card()).toBeNull()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toBeUndefined()
  })

  it('closes the card on a Save with no change, holding nothing (D-32, D-87)', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    openFolder()
    mode('Create/Edit')
    await clickPart(pick(2))
    expect(box('Editing').getByText('Editing Pocket')).toBeInTheDocument()
    fireEvent.click(footerButton('Save'))
    expect(card()).toBeNull()
    expect(featurePrompt()).toBeInTheDocument()
    expectNothingHeld()
  })

  it('takes one feature staged in Adopt on into Create/Edit: selected, or held here opened for editing (D-73)', async () => {
    await openPage({ draft: draftOf(['planned']), count: 3 })
    openFolder()
    // Not held here: its regions are the selection, ready for Create feature.
    await clickPart(pick(2))
    mode('Create/Edit')
    expect(screen.getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(
      box('Create/Edit')
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 2', 'Region 3'])
    expect(orangeRegions()).toEqual([2, 3])
    expect(footerButton('Create feature')).not.toBeDisabled()
    // The way back waits, as any leaving does (D-34).
    mode('Adopt')
    expect(box('Create/Edit').getByText('Confirm or Discard first.')).toBeInTheDocument()
    // One held here opens for editing, all of it selected, under Selection Mode.
    fireEvent.click(within(card()!).getByRole('button', { name: 'Discard' }))
    mode('Adopt')
    await clickPart(pick(1))
    expect(box('Adopt').getByText(staged('remove', 'Face'))).toBeInTheDocument()
    mode('Create/Edit')
    expect(box('Editing').getByText('Editing Face')).toBeInTheDocument()
    expect(orangeRegions()).toEqual([1, 6])
    expect(screen.getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    mode('Adopt')
    expect(box('Editing').getByText('Confirm or Discard first.')).toBeInTheDocument()
    // The edit over, Selection Mode is Create/Edit: the one the carry chose.
    fireEvent.click(within(card()!).getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('group', { name: 'Editing' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('holds what the leave rule lists while something is staged; the top bar’s Discard throws it away (D-34, D-35)', async () => {
    readFiveFromUp()
    await openPage({ draft: twoFolders(), count: 3 })
    openFolder()
    await adoptAt(1)
    // Two staged, so Create/Edit waits too: one alone would go on there (D-73).
    await clickPart(pick(2))
    await clickPart(pick(5))
    expect(box('Adopt').getByText(staged('add', 'Wall'))).toBeInTheDocument()
    const nudged = () => box('Adopt').queryByText('Confirm or Discard first.')
    expect(nudged()).toBeNull()
    // Another folder waits.
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    expect(card()).toBeInTheDocument()
    expect(card('Folder 2')).toBeNull()
    expect(nudged()).toBeInTheDocument()
    // Selection Mode, the part row, ⌘Z, Apply wait too.
    mode('Create/Edit')
    expect(screen.getByRole('button', { name: 'Adopt' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Bracket' }))
    expect(card()).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true })
    expect(pinnedRegions()).toContain(1)
    fireEvent.click(applyButton())
    expect(stub.server?.version).toBe(1)
    // On overlap isn't on the list.
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
    expect(screen.getByRole('button', { name: 'Keep both' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // The top bar's Discard throws staged work away with the rest.
    fireEvent.click(discardButton())
    expectNothingHeld()
    expect(box('Adopt').getByText('No features selected yet.')).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    expect(card('Folder 2')).toBeInTheDocument()
  })

  it('takes off a feature mapped at a face without the pop-up; with none mapped there, asks (D-86)', async () => {
    await openPage({ draft: draftOf(['floor']), count: 3 })
    openFolder()
    // Face 3 is the floor Folder 1 holds and part of the pocket: the floor is mapped, so it is
    // staged out at once.
    await clickPart(pick(3))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(box('Adopt').getByText(staged('remove', 'Face'))).toBeInTheDocument()
    // Staged out, nothing is mapped there: the next click asks.
    await clickPart(pick(3))
    const popup = within(screen.getByRole('menu', { name: 'Region 3 is in 2 features' }))
    fireEvent.click(popup.getByRole('menuitem', { name: /^Pocket/ }))
    expect(box('Adopt').getByText(staged('add', 'Pocket'))).toBeInTheDocument()
    // Hover on face 3 lights what a click takes: the whole pocket, not the face alone.
    act(() => viewer().onHoverFeature?.(pick(3)))
    expect(hoverLit()).toEqual([2, 3])
    // The pocket staged in is mapped beside the floor's removal: a click on face 2 takes it off.
    await clickPart(pick(2))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(box('Adopt').queryByText(staged('add', 'Pocket'))).toBeNull()
    expect(box('Adopt').getByText(staged('remove', 'Face'))).toBeInTheDocument()
  })

  it('holds the top bar’s Review and a move from the lanes while something is staged (D-34)', async () => {
    await openPage({ draft: twoFolders(), count: 3 })
    openFolder()
    await clickPart(pick(2))
    expectNothingHeld()
    fireEvent.click(reviewButton()!)
    expect(box('Adopt').getByText('Confirm or Discard first.')).toBeInTheDocument()
    await expect(movePart(shown.part, 'review', { planPage: stub.handle })).rejects.toThrow(
      'Confirm or Discard first.',
    )
    expect(stub.move).not.toHaveBeenCalled()
    expect(box('Adopt').getByText(staged('add', 'Pocket'))).toBeInTheDocument()
    // Discarded, Review moves on.
    fireEvent.click(within(card()!).getByRole('button', { name: 'Discard' }))
    fireEvent.click(reviewButton()!)
    await waitFor(() => expect(stub.move).toHaveBeenCalledWith('a1', 'review'))
  })

  it('keeps what is staged and the open folder through a move the lanes refuse (D-34)', async () => {
    stub.plan = PLAN
    stub.server = twoFolders()
    const inLanes = {
      ...PART,
      assemblyName: 'Bracket',
      shapeCount: 1,
      countOverride: null,
      count: 1,
      noQuote: false,
    } as unknown as PartSummary
    // Keyed as the quote page keys the plan page: shown afresh by each change from the lanes.
    const QuotePage = () => {
      const [changes, setChanges] = useState(0)
      return (
        <MemoryRouter initialEntries={['/quotes/q1/assemblies/a1/plan?part=p1']}>
          <Toast.Provider>
            <Toast.List />
            <Dialog.Provider>
              <UnitsProvider>
                <Timeline
                  quote={
                    {
                      id: 'q1',
                      status: 'new',
                      revision: { id: 'r1' },
                      payment: null,
                      purchaseOrder: null,
                      parts: [inLanes],
                    } as unknown as QuoteDetail
                  }
                  parts={[inLanes]}
                  selectedPartId="p1"
                  view="parts"
                  locked={false}
                  onChanged={() => setChanges((count) => count + 1)}
                />
                <PartPlan key={changes} part={inLanes} locked={false} onChanged={stub.onChanged} />
              </UnitsProvider>
            </Dialog.Provider>
          </Toast.Provider>
        </MemoryRouter>
      )
    }
    readFiveFromUp()
    render(<QuotePage />)
    await waitFor(() =>
      expect(within(planTree()).getByRole('button', { name: /^Ignore, / })).toBeInTheDocument(),
    )
    openFolder()
    mode('Create/Edit')
    await clickPart(pick(5))
    const staged = () =>
      expect(
        box('Create/Edit')
          .getAllByRole('listitem')
          .map((each) => each.textContent),
      ).toEqual(['Region 5'])
    staged()
    // From the card's menu.
    const lane = () => within(screen.getByRole('region', { name: /^Plan Part: / }))
    await userEvent.click(lane().getByRole('button', { name: 'Actions for Bracket' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to Review Plan/ }))
    expect(await screen.findByText('Part not moved')).toBeInTheDocument()
    expect(screen.getByText('Confirm or Discard first.')).toBeInTheDocument()
    staged()
    expect(card()).toBeInTheDocument()
    // Dragged to Review Plan's lane.
    const lanes = ['Plan Part', 'Review Plan']
    const layout = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        const top = lanes.findIndex((lane) =>
          (this.getAttribute('aria-label') ?? '').startsWith(`${lane}:`),
        )
        const [y, size] = top < 0 ? [-1000, 0] : [top * 100, 100]
        return {
          x: 0,
          y,
          top: y,
          left: 0,
          right: size,
          bottom: y + size,
          width: size,
          height: size,
          toJSON: () => ({}),
        }
      })
    await dragTo(lane().getByRole('link', { name: /Bracket/ }).parentElement!, 5, { y: 150 })
    layout.mockRestore()
    await waitFor(() => expect(screen.getAllByText('Part not moved')).toHaveLength(2))
    staged()
    expect(card()).toBeInTheDocument()
    expect(stub.move).not.toHaveBeenCalled()
  })

  it('says in the Editing box what Save also takes, and what stops being ignored (D-40, D-41)', async () => {
    readFiveFromUp()
    await openPage({
      draft: { ...draftOf(['c0ffee', 'planned']), done: [5], doneKernel: 'k1' },
      count: 2,
    })
    openFolder()
    mode('Create/Edit')
    await clickPart(pick(2))
    expect(box('Editing').getByText('Editing Pocket')).toBeInTheDocument()
    await clickPart(pick(1))
    await clickPart(pick(5))
    expect(box('Editing').getByText('Face loses 1 region')).toBeInTheDocument()
    expect(box('Editing').getByText('1 region stops being ignored')).toBeInTheDocument()
    fireEvent.click(footerButton('Save'))
    expect(card()).toBeNull()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toEqual([
      { regions: [6], preparationId: 'prep-1' },
      { regions: [1, 2, 3, 5], preparationId: 'prep-1' },
    ])
    expect(stub.server?.done).toEqual([])
  })

  it('holds Delete setup, Delete all setups and a row dropped in another setup while something is staged (D-34)', async () => {
    await openPage({
      draft: {
        ...draftOf(),
        ...planOfFolders([
          { id: 'g1', name: 'Folder A', direction: up, features: ['c0ffee'] },
          { id: 'g2', name: 'Folder B', direction: up, features: [] },
        ]),
      },
      count: 3,
    })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder A active' }))
    await clickPart(pick(1))
    expect(box('Adopt').getByText(staged('add', 'Face'))).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Actions for Folder A' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete setup' }))
    expect(box('Adopt').getByText('Confirm or Discard first.')).toBeInTheDocument()
    expectNothingHeld()
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Delete all setups/ }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expectNothingHeld()
    const dropPocketInB = async () => {
      const layout = layOutRows({ 'job-1': 0, g1: 100, g2: 200 }, 'Pocket')
      try {
        await dragTo(
          within(planTree())
            .getAllByRole('button', { name: 'Pocket' })
            .find((each) => each.hasAttribute('data-tree-row'))!,
          105,
          { y: 215 },
        )
      } finally {
        layout.mockRestore()
      }
    }
    await dropPocketInB()
    expectNothingHeld()
    expect(box('Adopt').getByText(staged('add', 'Face'))).toBeInTheDocument()
    // Discarded, the drop goes.
    fireEvent.keyDown(window, { key: 'Escape' })
    await dropPocketInB()
    expect(discardButton()).not.toBeDisabled()
  })

  it('moves a hole to the folder facing its other way by Adopt, said before Confirm (workflow 3)', async () => {
    // A hole Toolpath reads from +Z and from +X, the same region either way.
    stub.model = {
      ...MODEL,
      regions: [...MODEL.regions, { idx: 7, area: 12, shapeKind: 'Cylinder' }],
      features: [
        ...MODEL.features,
        { tag: 'holeUp', featureType: 'hole', regionIdxs: [7], machiningDirection: up },
        { tag: 'holeSide', featureType: 'hole', regionIdxs: [7], machiningDirection: side },
      ],
    }
    await openPage({ draft: twoFolders(['holeUp']), count: 4 })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    await clickPart(pick(7))
    // Only the reading from this folder's way is offered: no pop-up.
    expect(screen.queryByRole('menu')).toBeNull()
    expect(box('Adopt').getByText(staged('add', 'Hole'))).toBeInTheDocument()
    // Another folder's feature it overlaps: under On overlap, opened line by line (D-36).
    expect(box('Adopt').queryByText(/leaves/)).toBeNull()
    expect(box('Adopt').queryByRole('list', { name: 'Overlaps' })).toBeNull()
    fireEvent.click(box('Adopt').getByRole('button', { name: '1 overlap' }))
    expect(overlapsIn('Adopt')).toEqual(['Hole (Folder 1)› to Hole'])
    expectNothingHeld()
    fireEvent.click(footerButton('Confirm'))
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => setup.features)).toEqual([[], ['holeSide']])
  })

  it('marks the feature Adopt takes from a split one with what splits, not a line of its own (D-82)', async () => {
    // Folder 1's chamfer runs 2–5–4; Folder 2 adopts face 5, read as a wall from +X.
    stub.model = {
      ...MODEL,
      features: [
        { tag: 'band', featureType: 'chamfer', regionIdxs: [2, 4, 5], machiningDirection: up },
        { tag: 'wall5', featureType: 'wall', regionIdxs: [5], machiningDirection: side },
        ...MODEL.features,
      ],
    }
    await openPage({ draft: twoFolders(['band']), count: 2 })
    act(() =>
      viewer().onFaceGraph?.(
        new Map([
          [2, new Map([[5, 90]])],
          [
            5,
            new Map([
              [2, 90],
              [4, 90],
            ]),
          ],
          [4, new Map([[5, 90]])],
        ]),
      ),
    )
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    await clickPart(pick(5))
    const row = box('Adopt').getByText(staged('add', 'Wall')).closest('li')!
    expect(
      within(row).getByRole('img', { name: 'Chamfer (Folder 1) splits into 2 features.' }),
    ).toBeInTheDocument()
    expect(box('Adopt').queryByText(/splits into/)).toBeNull()
  })

  it('says each feature Create feature takes from as a note of its own (D-41)', async () => {
    readFiveFromUp()
    await openPage({ draft: draftOf(['c0ffee', 'planned']), count: 3 })
    openFolder()
    mode('Create/Edit')
    await clickPart(pick(5))
    await clickPart(pick(2))
    await clickPart(pick(1))
    const notes = screen
      .getByRole('group', { name: 'Create/Edit' })
      .querySelectorAll('[data-note="attention"]')
    expect([...notes].map((note) => note.textContent)).toEqual([
      'Pocket loses 1 region',
      'Face loses 1 region',
    ])
  })

  it('selects a held feature whole on a Create/Edit Shift-click, without opening it, to start a new one (D-31, workflow 4)', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    openFolder()
    mode('Create/Edit')
    await clickPart(shiftPick(2))
    expect(screen.queryByRole('group', { name: 'Editing' })).toBeNull()
    expect(
      box('Create/Edit')
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 2', 'Region 3'])
    // A region clicked away: the rest becomes the new feature, taken from the pocket.
    await clickPart(pick(3))
    expect(box('Create/Edit').getByText('Pocket loses 1 region')).toBeInTheDocument()
    fireEvent.click(footerButton('Create feature'))
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toEqual([
      { regions: [3], preparationId: 'prep-1' },
      { regions: [2], preparationId: 'prep-1' },
    ])
  })

  it('holds a row’s pick, pencil and ✕, Add folder, Clear ignored faces, Undo, Redo and Delete while something is staged (D-34)', async () => {
    await openPage({
      draft: { ...twoFolders(['c0ffee', 'planned']), done: [5], doneKernel: 'k1' },
      count: 2,
    })
    openFolder()
    expandFolder1()
    // An edit undone, so Redo has one to take.
    fireEvent.click(screen.getByRole('radio', { name: '3+2' }))
    fireEvent.click(undoButton())
    expect(screen.getByRole('radio', { name: '3 axis' })).toHaveAttribute('aria-checked', 'true')
    // Add folder pressed, then the pocket opened for editing from its pencil, which ends the
    // picking: its box held the right column (D-48).
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const f1 = () => within(document.querySelector<HTMLElement>('[data-setup-row="f1"]')!)
    fireEvent.click(f1().getByRole('button', { name: 'Edit Pocket' }))
    expect(screen.getByRole('button', { name: 'Add setup' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    const staged = () => {
      expect(card()).toBeInTheDocument()
      expect(box('Editing').getByText('Editing Pocket')).toBeInTheDocument()
      expect(box('Editing').getByText('Confirm or Discard first.')).toBeInTheDocument()
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expectNothingHeld()
    }
    fireEvent.click(f1().getByRole('button', { name: 'Face' }))
    expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    staged()
    fireEvent.click(f1().getByRole('button', { name: 'Edit Face' }))
    expect(box('Editing').queryByText('Editing Face')).toBeNull()
    staged()
    fireEvent.click(f1().getByRole('button', { name: 'Take Face out' }))
    expect(f1().getByRole('button', { name: 'Face' })).toBeInTheDocument()
    staged()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    expect(screen.getByRole('button', { name: 'Add setup' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    // No Z axis being picked, in a box or a card.
    expect(screen.queryByText('Click a face')).toBeNull()
    staged()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Actions for Ignore' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear ignored faces' }))
    expect(within(planTree()).getByRole('button', { name: 'Ignore, 1' })).toBeInTheDocument()
    staged()
    fireEvent.click(redoButton())
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true })
    expect(screen.getByRole('radio', { name: '3 axis' })).toHaveAttribute('aria-checked', 'true')
    staged()
    fireEvent.click(undoButton())
    staged()
    fireEvent.keyDown(window, { key: 'Delete' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    staged()
    // Discarded, the same row's pick shows its feature.
    fireEvent.click(within(card()!).getByRole('button', { name: 'Discard' }))
    fireEvent.click(f1().getByRole('button', { name: 'Face' }))
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
  })

  it('holds Auto folders and Auto plan while a tray has something staged (D-34)', async () => {
    await openPage({
      mountAt: 'setup',
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    await clickPart(pick(5))
    const tray = () => within(screen.getByRole('region', { name: 'Ignore' }))
    fireEvent.click(screen.getByRole('button', { name: 'Auto setups' }))
    fireEvent.click(screen.getByRole('button', { name: 'Auto plan' }))
    expect(within(planTree()).queryByRole('radio', { name: 'Make Folder 1 active' })).toBeNull()
    expect(tray().getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(
      tray()
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 5'])
    expectNothingHeld()
  })

  it('lets a setup’s workholding and order change with something staged: the leave rule doesn’t cover them', async () => {
    await openPage({ draft: twoFolders(), count: 3 })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    await clickPart(pick(4))
    expect(box('Adopt').getByText(staged('add', 'Open pocket'))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    fireEvent.keyDown(window, { key: 'ArrowUp', altKey: true })
    expect(box('Adopt').queryByText('Confirm or Discard first.')).toBeNull()
    expect(box('Adopt').getByText(staged('add', 'Open pocket'))).toBeInTheDocument()
    fireEvent.click(footerButton('Confirm'))
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => [setup.id, setup.features])).toEqual([
      ['f2', ['slot']],
      ['f1', []],
    ])
    expect(stub.server?.setups[0]?.workholding).toBe('thinAir')
  })

  it('says why the plan is locked: Toolpath at work on the part, not a revision sent', async () => {
    await openPage({ part: CHANGED, draft: { ...draftOf(['c0ffee']), changed: true } })
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    showPart({ ...CHANGED, state: { kind: 'analyzing' }, plan: 'pending' })
    const working = 'Locked while Toolpath works on the part'
    expect(
      within(screen.getByRole('region', { name: 'Ignore' })).getByText(working),
    ).toBeInTheDocument()
    await clickPart(pick(2))
    expect(within(featureSection()).getByText(working)).toBeInTheDocument()
  })

  it('backs out one step at a time on Escape: what’s staged, then the box (D-43)', async () => {
    readFiveFromUp()
    await openPage()
    openFolder()
    mode('Create/Edit')
    await clickPart(pick(5))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(box('Create/Edit').getByText('No regions selected yet.')).toBeInTheDocument()
    expect(card()).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(card()).toBeNull()
    expect(featurePrompt()).toBeInTheDocument()
    // Selection Mode is one setting for the page (D-42): back in the folder, still Create/Edit.
    openFolder()
    expect(screen.getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('adds a setup at once from a face picked facing one of the part’s analyzed directions, its clicks then Selection Mode’s (workflow 9, D-48, D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    // Nothing is selected or ready to confirm.
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toEqual([])
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    expect(aim().getByRole('button', { name: 'Add setup' })).toBeDisabled()
    // The setup added, its own card open, its clicks Selection Mode's.
    await clickPart(facePick(3, side))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    expect(aim().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe('live')
    expect(aim().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe('idle')
    // Its Z row says the way it faces, and nothing more (Q15).
    expect(
      within(aim().getByRole('group', { name: 'Machine Z axis' })).getByText('+X'),
    ).toBeInTheDocument()
    // Analyzed already: nothing is sent to Toolpath.
    expect(stub.asked).toEqual([])
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => setup.direction)).toEqual([up, side])
  })

  it('opens the setup added on its card, not on a feature selected before (D-54)', async () => {
    await openPage()
    // Inspect: a click on the part selects its feature, which the right column shows.
    await clickPart(pick(2))
    expect(featureHeading(/Pocket/)).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    // −Y waits for Add setup: Toolpath has not analyzed it.
    await clickPart(facePick(3, { x: 0, y: -1, z: 0 }))
    addSetupAndOpen()
    // Its card, the feature put down.
    expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    expect(viewer().selection ?? []).toEqual([])
  })

  it('adds the setup 3 axis, with the workholding it starts with (D-54)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, side))
    await applyPlan()
    expect(foldersOf(stub.server)[1]).toMatchObject({ direction: side })
    expect(foldersOf(stub.server)[1]?.process).toBeUndefined()
    expect(stub.server?.setups[1]?.workholding).toBe('syntheticVise')
  })

  it('opens Add setup on the new setup’s whole card, its settings changed before its Z axis (D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    // Every setting of a setup's card, as the setup will be made: 3 axis, in a vise.
    expect(aim().getByText('Process Type')).toBeInTheDocument()
    expect(aim().getByRole('radio', { name: '3 axis' })).toHaveAttribute('aria-checked', 'true')
    expect(aim().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vise')
    // Its Machine Z axis takes the clicks; Selection Mode is there whole, waiting for it, dimmed
    // and with nothing said (Q15).
    expect(aim().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe('live')
    expect(aim().getByText('Click a face')).toBeInTheDocument()
    expect(aim().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe(
      'waiting',
    )
    expect(aim().queryByText('Pick the Machine Z axis first.')).toBeNull()
    expect(aim().getByRole('button', { name: 'Add setup' })).toBeDisabled()
    // A setting changes on the card, held there: nothing added till the axis is picked.
    fireEvent.click(aim().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    expect(aim().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('None')
    // Selection Mode, waiting, takes no click.
    fireEvent.click(aim().getByRole('button', { name: 'Create/Edit' }))
    expect(aim().getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(aim().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe(
      'waiting',
    )
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(undoButton()).toBeDisabled()
  })

  it('adds a new setup at once with the settings changed on its card before its Z axis, as one Undo step (D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    fireEvent.click(aim().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    await clickPart(facePick(3, side))
    // Added with it, its own card open on it, its clicks Selection Mode's.
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    expect(aim().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('None')
    expect(aim().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe('live')
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(undoButton()).toBeDisabled()
  })

  it('adds a waiting pick by Add setup with the settings held on its card, as one Undo step, its card staying open (D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    fireEvent.click(aim().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    // A hole along +X, analyzed: it waits, to be flipped first.
    await clickPart(facePick(3, side, 'round'))
    fireEvent.click(aim().getByRole('button', { name: 'Add setup' }))
    // Added with it, its card staying open on it to work on, its clicks Selection Mode's.
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    expect(aim().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('None')
    expect(aim().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe('live')
    expect(aim().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe('idle')
    // One step: the setup and the setting it was held with go together.
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(undoButton()).toBeDisabled()
  })

  describe('opens the new setup’s card, not a feature selected before Add setup (D-90)', () => {
    const addFrom = async (pickAxis: () => Promise<void>) => {
      await openPage()
      await clickPart(pick(2))
      expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      await pickAxis()
      const added = within(screen.getByRole('region', { name: 'Setup 1 details' }))
      expect(added.getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe(
        'live',
      )
      expect(screen.queryByRole('button', { name: '‹ Setup 1' })).toBeNull()
    }

    it('added at once, by a flat face', async () => {
      await addFrom(() => clickPart(facePick(3, side)))
    })

    it('added by Add setup, a hole waiting for it', async () => {
      await addFrom(async () => {
        await clickPart(facePick(3, side, 'round'))
        fireEvent.click(
          within(screen.getByRole('region', { name: 'Setup 1 details' })).getByRole('button', {
            name: 'Add setup',
          }),
        )
      })
    })
  })

  it('reads a pick another setup faces with the settings held on the card (D-52, D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    // Held in no workholding, it joins no group Folder 1 is in: +Z is its to take.
    fireEvent.click(aim().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    await clickPart(facePick(3, up))
    expect(
      within(planTree()).getByRole('radio', { name: 'Make Setup 1 active' }),
    ).toBeInTheDocument()
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => setup.direction)).toEqual([up, up])
  })

  it('starts each new setup’s card from the setup above, a card closed by Escape or ✕ keeping nothing held', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    fireEvent.click(aim().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Setup 1 details' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    expect(aim().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vise')
    // Its ✕ drops what was held too.
    fireEvent.click(aim().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    fireEvent.click(aim().getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Setup 1 details' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    expect(aim().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vise')
    expect(undoButton()).toBeDisabled()
  })

  it('holds a pick facing none of the part’s directions for Add setup, which adds it with the settings held, as one Undo step, its card staying open (D-49, D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    fireEvent.click(aim().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    // The face lights up while its direction is staged, its way drawn at once; nothing added.
    await clickPart(facePick(3, tilted))
    expect(viewer().ownArrows).toMatchObject([{ direction: tilted }])
    expect(viewer().pickedRegions).toEqual([3])
    expect(aim().getByText('Perpendicular to Region 3')).toBeInTheDocument()
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(stub.asked).toEqual([])
    fireEvent.click(aim().getByRole('button', { name: 'Add setup' }))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(stub.asked).toEqual([tilted])
    // Its card goes on, Toolpath analyzing the way it faces, with the setting held.
    expect(aim().getByText(/^Analyzing .+…$/)).toBeInTheDocument()
    expect(aim().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('None')
    // One step: the setup and the setting it was held with go together.
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(undoButton()).toBeDisabled()
  })

  it('holds a flat face along a direction Toolpath has not analyzed yet for Add setup, as a hole’s (D-56, D-90)', async () => {
    const down = { x: 0, y: -1, z: 0 }
    // Toolpath detected −Y and has not analyzed it: a click is no ask for its analysis.
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    await clickPart(facePick(3, down))
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(aim().getByText('Perpendicular to Region 3')).toBeInTheDocument()
    expect(undoButton()).toBeDisabled()
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(stub.asked).toEqual([])
    // Selection Mode pressed adds it, its card going on there, live.
    fireEvent.click(aim().getByRole('group', { name: 'Selection Mode' }))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(stub.asked).toEqual([down])
  })

  it('takes back the folder and its process with one Undo (D-54)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, side))
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(undoButton()).toBeDisabled()
  })

  /** Toolpath's own plan's stock: a block square to the part, so its sides are ±X, ±Y and ±Z. */
  const openStocked = async () => {
    const baseline = {
      partId: 'p1',
      planId: 'plan-1',
      setups: [],
      stock: {
        lower: { x: 0, y: 0, z: 0 },
        upper: { x: 10, y: 10, z: 10 },
        frame: {
          location: { x: 0, y: 0, z: 0 },
          axis: { x: 0, y: 0, z: 1 },
          refDirection: { x: 1, y: 0, z: 0 },
        },
      },
    }
    await openPage({ estimate: { ...ESTIMATE, baseline } as unknown as EstimateStatePayload })
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
  }
  it('hides the stock and the part’s arrows while picking, drawing only the way picked', async () => {
    await openStocked()
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toEqual([])
    expect(viewer().onPickArrow).toBeUndefined()

    const minusY = { x: 0, y: -1, z: 0 }
    await clickPart(facePick(3, minusY))
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toMatchObject([{ direction: minusY }])
    expect(viewer().pickedRegions).toEqual([3])

    const box = screen.getByRole('region', { name: 'Setup 1 details' })
    // −Y, a stock side and none of the part's directions: the first colour no row has, Folder 1
    // holding the first.
    const color = 2
    const drawn = document.createElement('span')
    drawn.style.color = cssColor(color)
    expect(box.querySelector<SVGElement>('header svg')?.style.color).toBe(drawn.style.color)
    // −Y waits: Selection Mode pressed adds it, its card going on.
    fireEvent.click(within(box).getByRole('group', { name: 'Selection Mode' }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    // The colour it was shown in is its own: nothing picked, nothing kept for it.
    expect(stub.rowColorSaves).toEqual([])
    expect(treeGlyphColor('Setup 1')).toBe(drawn.style.color)
    expect(viewer().ownArrows).toEqual([{ direction: minusY, color, index: -1 }])
  })

  it('puts picking away while the plan is locked, and takes it up again once it unlocks (D-48)', async () => {
    await openStocked()
    showPart(shown.part, true)
    // The picker closes and the part’s regular arrows return.
    expect(screen.queryByRole('region', { name: 'Setup 1 details' })).toBeNull()
    expect(screen.queryByText(/Click a flat face/)).toBeNull()
    expect(viewer().ownArrows).toEqual([])
    expect(viewer().onPickArrow).toBeUndefined()
    expect(viewer().arrows).toEqual([0])
    showPart(shown.part, false)
    expect(screen.getByRole('region', { name: 'Setup 1 details' })).toBeInTheDocument()
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toEqual([])
  })

  it('lets Escape past a pick put away while the plan is locked, to close the list (D-48)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Show the Not machined list' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, tilted))
    showPart(shown.part, true)
    expect(screen.queryByRole('region', { name: 'Setup 1 details' })).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
  })

  it('takes the part’s own direction for a face within 0.1° of it (D-49)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const near = { x: Math.cos(0.001), y: Math.sin(0.001), z: 0 }
    // Read as +X, analyzed: added at once.
    await clickPart(facePick(3, near))
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => setup.direction)).toEqual([up, side])
  })

  it('flips a pick to the other side, a hole’s as a face’s (D-51)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    await clickPart(facePick(3, { x: -1, y: 0, z: 0 }, 'round'))
    expect(aim().getByText('Aligned with Region 3')).toBeInTheDocument()
    expect(viewer().ownArrows).toMatchObject([{ direction: { x: -1, y: 0, z: 0 } }])
    // Flip is its row's last definition: a dl's group holds only dt and dd.
    expect(aim().getByRole('button', { name: 'Flip' }).closest('dl > div > dd')).not.toBeNull()
    fireEvent.click(aim().getByRole('button', { name: 'Flip' }))
    expect(aim().getByText('Aligned with Region 3, flipped')).toBeInTheDocument()
    expect(viewer().ownArrows).toMatchObject([{ direction: { x: 1, y: 0, z: 0 } }])
  })

  it('holds a hole picked along one of the part’s directions for Add setup, Flip offered first (D-51, D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    // +X is the part's, but a hole is read from the end facing the camera: it waits, to be flipped.
    await clickPart(facePick(3, side, 'round'))
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(aim().getByText('Aligned with Region 3')).toBeInTheDocument()
    fireEvent.click(aim().getByRole('button', { name: 'Flip' }))
    fireEvent.click(aim().getByRole('button', { name: 'Add setup' }))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(stub.asked).toEqual([{ x: -1, y: 0, z: 0 }])
    // Its card stays open on it, Toolpath analyzing −X.
    expect(aim().getByText('Analyzing −X…')).toBeInTheDocument()
  })

  it('says which folder faces a picked direction already, and opens it (D-52)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    await clickPart(facePick(3, up))
    // Only the sentence is announced: Open sits beside the live region, not in it.
    expect(aim().getByRole('status')).toHaveTextContent(/^Folder 1 already faces this way\.$/)
    expect(aim().getByRole('button', { name: 'Add setup' })).toBeDisabled()
    fireEvent.click(aim().getByRole('button', { name: 'Open Folder 1' }))
    // No Z axis being picked, in a box or a card.
    expect(screen.queryByText('Click a face')).toBeNull()
    expect(card()).toBeInTheDocument()
  })

  it('holds a pick another folder faces when Selection Mode is pressed, Discard live to drop it (D-34)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    await clickPart(facePick(3, up))
    fireEvent.click(aim().getByRole('group', { name: 'Selection Mode' }))
    expect(aim().getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(aim().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe('live')
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    // The nudge points at a footer it can be answered in: Add setup can't take the pick, Discard can.
    expect(aim().getByRole('button', { name: 'Add setup' })).toBeDisabled()
    const discard = aim().getByRole('button', { name: 'Discard' })
    expect(discard).not.toBeDisabled()
    fireEvent.mouseEnter(discard.closest('[data-trigger]')!)
    expect(
      await screen.findByText('Drop what is staged here; the plan stays as it was.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Nothing is staged.')).toBeNull()
    fireEvent.click(discard)
    expect(aim().getByText('Click a face')).toBeInTheDocument()
    expect(aim().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe(
      'waiting',
    )
  })

  it('adds a waiting pick by Create/Edit pressed, its clicks then in Create/Edit (D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    // A hole along +X, analyzed: it waits, to be flipped first.
    await clickPart(facePick(3, side, 'round'))
    fireEvent.click(aim().getByRole('button', { name: 'Create/Edit' }))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    expect(aim().getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('adds a waiting pick by Keep both pressed, On overlap changed too (D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    await clickPart(facePick(3, side, 'round'))
    expect(aim().getByRole('button', { name: 'Keep both' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    fireEvent.click(aim().getByRole('button', { name: 'Keep both' }))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    expect(aim().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe('live')
    expect(aim().getByRole('button', { name: 'Keep both' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('asks for a flat or round face where the one clicked has no axis, keeping a pick (D-48)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    await clickPart(facePick(3, tilted))
    await clickPart(facePick(4, null))
    expect(aim().getByText('Pick a flat face or a round one.')).toBeInTheDocument()
    expect(aim().getByText('Perpendicular to Region 3')).toBeInTheDocument()
  })

  it('adds a folder facing a direction Toolpath never detected, and asks for it on Confirm (D-49)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, tilted))
    expect(stub.asked).toEqual([])
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Setup 1 details' })).getByRole('button', {
        name: 'Add setup',
      }),
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(stub.asked).toEqual([tilted])
  })

  it('draws a direction not analyzed yet in the colour its setup keeps (D-56)', async () => {
    const down = { x: 0, y: -1, z: 0 }
    // Toolpath detected −Y and has not analyzed it: the part's third direction.
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, down))
    expect(viewer().arrows).toEqual([])
    // The pick drawn at once, in the colour its card shows.
    expect(viewer().ownArrows).toMatchObject([{ direction: down, color: 3 }])
    const box = screen.getByRole('region', { name: 'Setup 1 details' })
    expect(box.querySelector<SVGElement>('header svg')?.style.color).toBe('rgb(0, 0, 3)')
    fireEvent.click(within(box).getByRole('button', { name: 'Add setup' }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    // Its card stays open on it, Toolpath analyzing −Y.
    expect(
      within(screen.getByRole('region', { name: 'Setup 1 details' })).getByText('Analyzing −Y…'),
    ).toBeInTheDocument()
    // −Y, the part's third direction, its own third colour, through the analysis that follows.
    expect(treeGlyphColor('Setup 1')).toBe('rgb(0, 0, 3)')
    expect(viewer().arrowColors).toContainEqual({ direction: down, color: 3 })
  })

  it('shows Toolpath analyzing in the new folder’s box, not in the tree (D-56)', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, down))
    // Not analyzed, it waits: Selection Mode pressed adds it, its card going on (D-90).
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Setup 1 details' })).getByRole('group', {
        name: 'Selection Mode',
      }),
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    const added = within(screen.getByRole('region', { name: 'Setup 1 details' }))
    expect(added.getByText('Analyzing −Y…')).toBeInTheDocument()
    // Nothing to adopt yet: no Selection Mode, no footer.
    expect(added.queryByRole('button', { name: 'Confirm' })).toBeNull()
    expect(within(planTree()).queryByText(/analyzing/i)).toBeNull()
    // Asked and not answered: nothing reads as failed meanwhile (D-79).
    expect(screen.queryByText('Toolpath could not analyze this direction')).toBeNull()
    expect(within(planTree()).queryByRole('img', { name: 'Analysis failed' })).toBeNull()
  })

  describe('a folder whose direction Toolpath could not analyze (D-79)', () => {
    const down = { x: 0, y: -1, z: 0 }
    const LIMIT = 'This part has reached its limit of added directions.'
    const added = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    /** Folder 2's block in the tree: its row and what is said under it. */
    const treeBlock = () =>
      within(within(planTree()).getByRole('button', { name: 'Setup 1' }).closest('li')!)
    const tick = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    /** A folder added facing −Y, which Toolpath never detected, its ask refused. */
    const addRefused = async () => {
      stub.answerDirections = async () => {
        throw new Error(LIMIT)
      }
      await openPage()
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      await clickPart(facePick(3, down))
      // Not analyzed, −Y waits: Selection Mode pressed adds it, its card going on (D-90).
      fireEvent.click(added().getByRole('group', { name: 'Selection Mode' }))
      await tick()
    }

    it('says so in its box, with the refusal, in place of its tools and footer', async () => {
      await addRefused()
      expect(added().getByRole('status')).toHaveTextContent(
        /^Toolpath could not analyze this direction.*Last try: This part has reached its limit/,
      )
      expect(added().queryByRole('button', { name: 'Adopt' })).toBeNull()
      expect(added().queryByRole('button', { name: 'Discard' })).toBeNull()
      expect(added().getByRole('button', { name: 'Delete setup' })).toBeInTheDocument()
      expect(added().getByRole('button', { name: 'Retry analysis' })).toBeInTheDocument()
      // Its settings stay above, to turn it to another way.
      expect(added().getByText('Part side facing up')).toBeInTheDocument()
    })

    it('turns to another way picked on the part, its card back to its tools', async () => {
      await addRefused()
      fireEvent.click(added().getByRole('button', { name: 'Pick on part' }))
      await clickPart(facePick(4, side))
      // The pick's own footer, in place of Delete setup and Retry analysis.
      expect(added().queryByRole('button', { name: 'Retry analysis' })).toBeNull()
      expect(footerButton('Set orientation')).not.toBeDisabled()
      fireEvent.click(footerButton('Set orientation'))
      expect(added().getByText('+X')).toBeInTheDocument()
      expect(screen.queryByText('Toolpath could not analyze this direction')).toBeNull()
      expect(added().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe(
        'idle',
      )
      expect(added().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe(
        'live',
      )
    })

    it('says so on its tree row, in place of its empty line', async () => {
      await addRefused()
      expect(treeBlock().getByRole('img', { name: 'Analysis failed' })).toBeInTheDocument()
      expect(
        treeBlock().getByText(
          'Toolpath could not analyze this direction. Open the setup to retry or delete it.',
        ),
      ).toBeInTheDocument()
      expect(treeBlock().queryByText('Nothing here yet.')).toBeNull()
    })

    it('asks again on Retry analysis, analyzing meanwhile, and forgets the refusal once asked', async () => {
      await addRefused()
      stub.answerDirections = null
      fireEvent.click(added().getByRole('button', { name: 'Retry analysis' }))
      await tick()
      expect(stub.asked).toEqual([down, down])
      expect(added().getByText('Analyzing −Y…')).toBeInTheDocument()
      expect(screen.queryByText(/^Last try:/)).toBeNull()
    })

    it('reads failed once a job settles with the direction dropped, with no refusal to show', async () => {
      await addRefused()
      stub.answerDirections = async () => ({ directionsPending: true })
      fireEvent.click(added().getByRole('button', { name: 'Retry analysis' }))
      await tick()
      // Held as asked, as the part is read again: analyzing.
      showPart({ ...shown.part, directionsPending: true, directionsAsked: [down] })
      expect(added().getByText('Analyzing −Y…')).toBeInTheDocument()
      // Settled, and the report has no −Y: failed, the earlier refusal gone with the ask.
      showPart({ ...shown.part, directionsPending: false, directionsAsked: [] })
      expect(added().getByText('Toolpath could not analyze this direction')).toBeInTheDocument()
      expect(screen.queryByText(/^Last try:/)).toBeNull()
    })

    /** A folder added facing −Y, its ask answered as `answer`. */
    const addAnswered = async (answer: { directionsPending: boolean }) => {
      stub.answerDirections = async () => answer
      await openPage()
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      await clickPart(facePick(3, down))
      // Not analyzed, −Y waits: Selection Mode pressed adds it, its card going on (D-90).
      fireEvent.click(added().getByRole('group', { name: 'Selection Mode' }))
      await tick()
    }
    const readsFailed = () =>
      screen.queryByText('Toolpath could not analyze this direction') !== null ||
      within(planTree()).queryByRole('img', { name: 'Analysis failed' }) !== null

    it('holds an ask answered pending as analyzing until the part is read again, then by the part', async () => {
      await addAnswered({ directionsPending: true })
      // Answered, the part not read again yet: still analyzing, its tools still away.
      expect(added().getByText('Analyzing −Y…')).toBeInTheDocument()
      expect(added().queryByRole('button', { name: 'Discard' })).toBeNull()
      expect(readsFailed()).toBe(false)
      // Read again, held as asked: analyzing by the part.
      showPart({ ...shown.part, directionsPending: true, directionsAsked: [down] })
      expect(added().getByText('Analyzing −Y…')).toBeInTheDocument()
      // Settled, the report without −Y: failed.
      showPart({ ...shown.part, directionsPending: false, directionsAsked: [] })
      expect(added().getByText('Toolpath could not analyze this direction')).toBeInTheDocument()
    })

    it('reads failed when the part is next read with the job already settled, not stuck analyzing', async () => {
      await addAnswered({ directionsPending: true })
      showPart({ ...shown.part, directionsPending: false, directionsAsked: [] })
      expect(added().getByText('Toolpath could not analyze this direction')).toBeInTheDocument()
      expect(screen.queryByText('Analyzing −Y…')).toBeNull()
    })

    /**
     * A folder added facing −Y, asked for and analyzed: the part read again as Toolpath settles it,
     * its directions version moved on, while the report of that version is still on its way.
     */
    const settleBeforeReport = async () => {
      await addAnswered({ directionsPending: true })
      showPart({ ...shown.part, directionsPending: true, directionsAsked: [down] })
      stub.holdReports = true
      showPart({
        ...shown.part,
        directionsPending: false,
        directionsAsked: [],
        directionsVersion: shown.part.directionsVersion + 1,
      })
    }
    /** The report held back lands, as `model`. */
    const landReport = (model: typeof MODEL) => {
      stub.model = model
      act(() => stub.landReport?.())
    }

    it('reads analyzing, not failed, until the report of the settled analysis is in', async () => {
      await settleBeforeReport()
      expect(added().getByText('Analyzing −Y…')).toBeInTheDocument()
      expect(readsFailed()).toBe(false)
      expect(added().queryByRole('button', { name: 'Delete setup' })).toBeNull()
      // In, with −Y analyzed: its tools.
      landReport({ ...MODEL, candidateDirections: [up, side, down] })
      expect(screen.queryByText('Analyzing −Y…')).toBeNull()
      expect(readsFailed()).toBe(false)
      expect(added().getByText('Selection Mode')).toBeInTheDocument()
    })

    it('reads failed once the report of the settled analysis is in without the direction', async () => {
      await settleBeforeReport()
      expect(readsFailed()).toBe(false)
      landReport(MODEL)
      expect(screen.queryByText('Analyzing −Y…')).toBeNull()
      expect(added().getByText('Toolpath could not analyze this direction')).toBeInTheDocument()
    })

    it('lets an ask go once its report is in, so a later report on its way does not revive it', async () => {
      // −Y detected: asked for, settled without it, it is still to be analyzed.
      const detected = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
      stub.model = detected
      await settleBeforeReport()
      expect(added().getByText('Analyzing −Y…')).toBeInTheDocument()
      landReport(detected)
      expect(screen.queryByText('Analyzing −Y…')).toBeNull()
      // Another analysis settles, its report on its way: −Y was not asked for this time.
      showPart({
        ...shown.part,
        directionsVersion: shown.part.directionsVersion + 1,
      })
      expect(screen.queryByText('Analyzing −Y…')).toBeNull()
    })

    it('reads nothing failed before the first report is in', async () => {
      stub.holdReports = true
      const facingDown = {
        ...draftOf(),
        ...planOfFolders([
          ...foldersOf(draftOf()),
          { id: 'f2', name: 'Setup 1', direction: down, features: [], groups: [] },
        ]),
      }
      // Opened as `openPage` opens it, but not waiting on what the report brings.
      stub.plan = PLAN
      stub.server = facingDown
      stub.estimate = ESTIMATE
      const first = { ...PART, stage: 'setup' } as PartSummary
      const rendered = render(page(false, first))
      shown = { rerender: rendered.rerender, locked: false, part: first }
      await waitFor(() =>
        expect(within(planTree()).getByRole('button', { name: 'Setup 1' })).toBeInTheDocument(),
      )
      expect(readsFailed()).toBe(false)
      // Its report in, without −Y: failed.
      landReport(MODEL)
      await waitFor(() => expect(readsFailed()).toBe(true))
    })

    it('lets an ask go at once when there was nothing left to analyze', async () => {
      await addAnswered({ directionsPending: false })
      expect(screen.queryByText('Analyzing −Y…')).toBeNull()
      expect(added().getByText('Toolpath could not analyze this direction')).toBeInTheDocument()
    })

    it('deletes the folder from its box, as its menu would', async () => {
      await addRefused()
      fireEvent.click(added().getByRole('button', { name: 'Delete setup' }))
      expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
      expect(screen.queryByRole('region', { name: 'Setup 1 details' })).toBeNull()
    })

    it('says so on a closed revision, offering nothing to do', async () => {
      const facingDown = {
        ...draftOf(),
        ...planOfFolders([
          ...foldersOf(draftOf()),
          { id: 'f2', name: 'Setup 1', direction: down, features: [], groups: [] },
        ]),
      }
      await openPage({ locked: true, draft: facingDown })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Setup 1 active' }))
      expect(added().getByText('Toolpath could not analyze this direction')).toBeInTheDocument()
      expect(added().queryByRole('button', { name: 'Retry analysis' })).toBeNull()
      expect(added().queryByRole('button', { name: 'Delete setup' })).toBeNull()
      // Nothing offered, nothing asked: the heading alone, in the box and on the tree row.
      expect(added().queryByText(/Nothing can be pinned|Retry, or delete/)).toBeNull()
      expect(
        treeBlock().getByText('Toolpath could not analyze this direction.'),
      ).toBeInTheDocument()
      expect(screen.queryByText(/retry or delete it/)).toBeNull()
    })
  })

  it('says a folder faces the way already for a face a hair off its direction, one the part lacks (D-52)', async () => {
    // Folder 2 faces a direction the part does not have yet — added, its analysis to come — so a
    // pick can only snap to it by the folders, never by the part's arrows.
    const withTilted = {
      ...draftOf(),
      ...planOfFolders([
        ...foldersOf(draftOf()),
        {
          id: 'f2',
          name: 'Folder 2',
          direction: tilted,
          features: [],
          groups: [],
          workholding: 'syntheticVise',
        },
      ]),
    }
    await openPage({ draft: withTilted })
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const angle = Math.atan2(0.6, 0.8) + 0.001
    await clickPart(facePick(3, { x: 0, y: Math.sin(angle), z: Math.cos(angle) }))
    const aim = within(screen.getByRole('region', { name: 'Setup 1 details' }))
    expect(aim.getByText('Folder 2 already faces this way.')).toBeInTheDocument()
    expect(aim.getByRole('button', { name: 'Add setup' })).toBeDisabled()
  })

  it.each([
    ['turned', side, '+X'],
    ['picked the way it already faces', up, '+Z'],
  ])(
    'opens a setup %s on its card, not under a feature selected while its Z axis was picked (D-91)',
    async (_, direction, shown) => {
      await openPage()
      openFolder()
      await adoptAt(2)
      fireEvent.click(within(card()!).getByRole('button', { name: 'Pick on part' }))
      // Nothing picked yet: a feature's row still selects it, its box held back by the picking.
      const row = within(planTree())
        .getAllByRole('button', { name: 'Pocket' })
        .find((each) => each.hasAttribute('data-tree-row'))!
      fireEvent.click(row)
      expect(row).toHaveAttribute('aria-pressed', 'true')
      await clickPart(facePick(3, direction))
      fireEvent.click(footerButton('Set orientation'))
      expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
      expect(within(card()!).getByText(shown)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Set orientation' })).toBeNull()
    },
  )

  it('turns a setup to the side picked again, staying open on its card, one Undo taking it back (D-54, D-87)', async () => {
    await openPage()
    openFolder()
    fireEvent.click(within(card()!).getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, side))
    fireEvent.click(footerButton('Set orientation'))
    // Unlike every other Confirm, the card stays open, the picking over.
    expect(card()).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Set orientation' })).toBeNull()
    expect(screen.queryByText(/^Click the part or a row/)).toBeNull()
    const z = () => within(within(card()!).getByText('Machine Z axis').closest('section')!)
    expect(z().getByText('+X')).toBeInTheDocument()
    fireEvent.click(undoButton())
    expect(z().getByText('+Z')).toBeInTheDocument()
    fireEvent.click(redoButton())
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.direction).toEqual(side)
  })

  it('holds a setup’s orientation being picked while something is staged, as the leave rule does (D-34)', async () => {
    await openPage({ count: 3 })
    openFolder()
    mode('Create/Edit')
    await clickPart(pick(2))
    fireEvent.click(screen.getByRole('button', { name: 'Pick on part' }))
    // Its Z axis is not picked: its section stays idle, Selection Mode's work in view.
    expect(
      within(card()!).getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget'],
    ).toBe('idle')
    expect(screen.getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(box('Create/Edit').getByText('1 region selected')).toBeInTheDocument()
  })

  it('stages nothing in a folder whose direction is still being analyzed (D-56)', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage({ count: 3 })
    // Create/Edit, one setting for the page: a click there would stage regions.
    openFolder()
    mode('Create/Edit')
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, down))
    // Not analyzed, it waits: Selection Mode pressed adds it, its card going on (D-90).
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Setup 1 details' })).getByRole('group', {
        name: 'Selection Mode',
      }),
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.getByText('Analyzing −Y…')).toBeInTheDocument()
    // Its click selects, as Inspect's does: nothing is held, so another folder opens at once.
    await clickPart(pick(2))
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
    expect(screen.queryByText('Confirm or Discard first.')).toBeNull()
    expect(card()).toBeInTheDocument()
  })

  it('draws the way picked as soon as a face is clicked, and Flip turns it', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage({ count: 3 })
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    expect(viewer().ownArrows ?? []).toEqual([])
    await clickPart(facePick(3, down))
    expect(viewer().ownArrows).toMatchObject([{ direction: down }])
    const aim = within(screen.getByRole('region', { name: 'Setup 1 details' }))
    fireEvent.click(aim.getByRole('button', { name: 'Flip' }))
    expect(viewer().ownArrows).toMatchObject([{ direction: { x: 0, y: 1, z: 0 } }])
  })

  it('names a setup’s Machine Z axis by its direction, and Flip reverses it', async () => {
    const down = { x: 0, y: -1, z: 0 }
    const back = { x: 0, y: 1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down, back] } as typeof MODEL
    await openPage({ count: 3 })
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, down))
    // Not analyzed, it waits: Selection Mode pressed adds it, its card going on (D-90).
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Setup 1 details' })).getByRole('group', {
        name: 'Selection Mode',
      }),
    )
    const setup = within((await screen.findByText('Machine Z axis')).closest('section')!)
    expect(setup.getByText('−Y')).toBeInTheDocument()
    // Flip keeps its own click in the idle Machine Z axis section: flipped at once, not picked.
    expect(setup.getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe('idle')
    fireEvent.click(setup.getByRole('button', { name: 'Flip' }))
    expect(await setup.findByText('+Y')).toBeInTheDocument()
    expect(screen.getByText('Analyzing +Y…')).toBeInTheDocument()
    expect(setup.getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe('idle')
  })

  it('outlines the section a click on the part works in, one at a time, all in the one card (D-89)', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage()
    openFolder()
    const folder = () => within(screen.getByRole('region', { name: 'Folder 1 details' }))
    const target = (name: string) => folder().getByRole('group', { name }).dataset['clickTarget']
    // Opened, its features are clicked for: Selection Mode live, its Z axis not.
    expect(target('Selection Mode')).toBe('live')
    expect(target('Machine Z axis')).toBe('idle')
    // Its Z axis section pressed: picked in the same card, its settings still there.
    fireEvent.click(folder().getByText('Machine Z axis'))
    expect(target('Machine Z axis')).toBe('live')
    expect(target('Selection Mode')).toBe('idle')
    // The axis it has now stays in view, by its direction alone, until a face is picked.
    const zAxis = () => within(folder().getByRole('group', { name: 'Machine Z axis' }))
    expect(zAxis().getByText('+Z')).toBeInTheDocument()
    expect(zAxis().queryByText(/Click a face/)).toBeNull()
    expect(folder().getByRole('combobox', { name: 'Workholding' })).toBeInTheDocument()
    expect(footerButton('Set orientation')).toBeDisabled()
    expect(folder().getByRole('button', { name: 'Discard' })).toBeDisabled()
    // Create/Edit pressed with nothing picked: the picking stops, the clicks go to Create/Edit.
    fireEvent.click(folder().getByRole('button', { name: 'Create/Edit' }))
    expect(target('Selection Mode')).toBe('live')
    expect(target('Machine Z axis')).toBe('idle')
    expect(folder().getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(folder().getByText('+Z')).toBeInTheDocument()
    // A face picked, then Adopt pressed: the pick holds, as staged work (D-34), never made by it.
    fireEvent.click(folder().getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, down))
    expect(zAxis().getByText('Perpendicular to Region 3')).toBeInTheDocument()
    fireEvent.click(folder().getByRole('button', { name: 'Adopt' }))
    expect(target('Machine Z axis')).toBe('live')
    expect(folder().getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(folder().getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(stub.asked).toEqual([])
    // Its own Confirm makes it, the card staying open on the setup, as every Z axis Confirm's
    // does (D-91); the picking ends.
    fireEvent.click(footerButton('Set orientation'))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Folder 1 active' })
        .checked,
    ).toBe(true)
    expect(target('Machine Z axis')).toBe('idle')
    expect(folder().getByText('−Y')).toBeInTheDocument()
    // A way not analyzed yet: Toolpath reads it in Selection Mode's place (D-56).
    expect(folder().getByText('Analyzing −Y…')).toBeInTheDocument()
  })

  it('turns a setup to another way picked on the part while Toolpath analyzes the one it faces', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, { x: 0, y: -1, z: 0 }))
    const setup = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    fireEvent.click(setup().getByRole('button', { name: 'Add setup' }))
    expect(await setup().findByText('Analyzing −Y…')).toBeInTheDocument()
    fireEvent.click(setup().getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(4, side))
    // −Y still analyzed under the pick, whose footer is there all the same.
    expect(setup().getByText('Analyzing −Y…')).toBeInTheDocument()
    expect(footerButton('Set orientation')).not.toBeDisabled()
    fireEvent.click(footerButton('Set orientation'))
    expect(setup().getByText('+X')).toBeInTheDocument()
    expect(setup().queryByText(/^Analyzing/)).toBeNull()
    expect(setup().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe(
      'live',
    )
  })

  it('holds Selection mode’s switch pressed by Space while a setup’s Z axis picked again is held, as a click', async () => {
    await openPage()
    openFolder()
    const folder = () => within(screen.getByRole('region', { name: 'Folder 1 details' }))
    fireEvent.click(folder().getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, side))
    const toggle = () => folder().getByRole('switch', { name: 'Selection mode' })
    const was = toggle().getAttribute('aria-checked')
    fireEvent.keyDown(toggle(), { key: ' ' })
    expect(folder().getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(toggle()).toHaveAttribute('aria-checked', was!)
    // Nothing picked: Space stops the picking and turns the switch, as a click would.
    fireEvent.click(folder().getByRole('button', { name: 'Discard' }))
    fireEvent.keyDown(toggle(), { key: ' ' })
    expect(toggle()).not.toHaveAttribute('aria-checked', was!)
    expect(folder().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe(
      'idle',
    )
  })

  it.each(['mouse', 'keyboard'] as const)(
    'opens On overlap’s help by %s while a setup’s Z axis is picked again, the pick neither held up nor ended',
    async (by) => {
      const user = userEvent.setup()
      await openPage()
      openFolder()
      const folder = () => within(screen.getByRole('region', { name: 'Folder 1 details' }))
      const zAxis = () => folder().getByRole('group', { name: 'Machine Z axis' })
      const press = async (element: HTMLElement) => {
        if (by === 'mouse') {
          await user.click(element)
        } else {
          act(() => element.focus())
          await user.keyboard('{Enter}')
        }
      }
      const openHelp = async () => {
        await press(folder().getByRole('button', { name: 'About On overlap' }))
        const help = within(await screen.findByRole('dialog', { name: 'About On overlap' }))
        // Opened by a key, it takes the focus a frame later: a key pressed before then would have
        // the focus moved from under it, back to the link.
        if (by === 'keyboard') {
          await waitFor(() =>
            expect(document.activeElement).toBe(help.getByRole('link', { name: 'Learn more' })),
          )
        }
        return help
      }
      fireEvent.click(folder().getByRole('button', { name: 'Pick on part' }))
      // Nothing picked: its button and its link leave the picking on.
      const link = (await openHelp()).getByRole('link', { name: 'Learn more' })
      const followed = vi.fn((event: Event) => event.preventDefault())
      link.addEventListener('click', followed)
      await press(link)
      expect(followed).toHaveBeenCalledOnce()
      expect(zAxis().dataset['clickTarget']).toBe('live')
      await press(folder().getByRole('button', { name: 'About On overlap' }))
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'About On overlap' })).toBeNull(),
      )
      // A face picked: they open it still, and the pick is not nudged.
      await clickPart(facePick(3, side))
      const again = (await openHelp()).getByRole('link', { name: 'Learn more' })
      again.addEventListener('click', followed)
      await press(again)
      expect(followed).toHaveBeenCalledTimes(2)
      expect(folder().queryByText('Confirm or Discard first.')).toBeNull()
      expect(zAxis().dataset['clickTarget']).toBe('live')
      expect(within(zAxis()).getByText('Perpendicular to Region 3')).toBeInTheDocument()
    },
  )

  it('stops picking a setup’s Z axis again as the part moves to Review Plan, nothing left blank', async () => {
    await openPage()
    openFolder()
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Folder 1 details' })).getByRole('button', {
        name: 'Pick on part',
      }),
    )
    atStage('review')
    atStage('setup')
    // Plan Part opens on the part's details (D-28), and a face clicked picks nothing.
    expect(partDetails()).toBeInTheDocument()
    await clickPart(facePick(3, side))
    expect(screen.queryByText('Perpendicular to Region 3')).toBeNull()
  })

  it('keeps Discard live while a setup’s Z axis picked again is one another setup faces, and it drops only the pick', async () => {
    // Folder 2 along +X, held as Folder 1 is: +X is its alone.
    await openPage({
      draft: {
        ...draftOf(),
        ...planOfFolders([
          ...foldersOf(draftOf()),
          {
            id: 'f2',
            name: 'Folder 2',
            direction: side,
            features: [],
            groups: [],
            workholding: 'syntheticVise',
          },
        ]),
      },
    })
    openFolder()
    const folder = () => within(screen.getByRole('region', { name: 'Folder 1 details' }))
    fireEvent.click(folder().getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, side))
    expect(folder().getByText('Folder 2 already faces this way.')).toBeInTheDocument()
    // The card's ✕ waits on the pick (D-34): Confirm can't take it, but Discard can drop it.
    fireEvent.click(folder().getByRole('button', { name: 'Close' }))
    expect(folder().getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(footerButton('Set orientation')).toBeDisabled()
    const discard = () => folder().getByRole('button', { name: 'Discard' })
    expect(discard()).not.toBeDisabled()
    // Its tooltip says what it drops, not that nothing is staged.
    fireEvent.mouseEnter(discard().closest('[data-trigger]')!)
    expect(
      await screen.findByText('Drop what is staged here; the plan stays as it was.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Nothing is staged.')).toBeNull()
    fireEvent.click(discard())
    // The pick goes; the picking stays, the axis it has back in view.
    expect(folder().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe(
      'live',
    )
    expect(
      within(folder().getByRole('group', { name: 'Machine Z axis' })).getByText('+Z'),
    ).toBeInTheDocument()
    expect(discard()).toBeDisabled()
    expect(undoButton()).toBeDisabled()
  })

  it('ends picking quietly when a setup’s Machine Z axis is picked again the way it faces (D-91)', async () => {
    await openPage()
    openFolder()
    const folder = () => within(screen.getByRole('region', { name: 'Folder 1 details' }))
    fireEvent.click(folder().getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, up))
    expect(footerButton('Set orientation')).not.toBeDisabled()
    fireEvent.click(footerButton('Set orientation'))
    // Nothing to change: the card stays open, its clicks back in Selection Mode, nothing edited or
    // asked.
    expect(undoButton()).toBeDisabled()
    expect(stub.asked).toEqual([])
    expect(folder().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe(
      'idle',
    )
    expect(folder().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe(
      'live',
    )
    expect(folder().getByText('+Z')).toBeInTheDocument()
  })

  it('takes a pick a hair off the way a setup already faces as that way, nothing changed (D-91)', async () => {
    // A way of its own, none of the part's directions, so the pick is not snapped to one of them.
    const tilted = { x: 0.6, y: 0, z: 0.8 }
    const drawn = draftOf()
    await openPage({
      draft: { ...drawn, setups: [{ ...drawn.setups[0]!, direction: tilted }] },
    })
    openFolder()
    fireEvent.click(within(card()!).getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, { x: 0.6000001, y: 0, z: 0.7999999 }))
    fireEvent.click(footerButton('Set orientation'))
    expect(
      within(card()!).getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget'],
    ).toBe('idle')
    expect(undoButton()).toBeDisabled()
    expect(stub.asked).toEqual([])
  })

  describe('a setup’s Z axis picked again in its card', () => {
    const folder = () => within(card()!)
    const zAxis = () => folder().getByRole('group', { name: 'Machine Z axis' })
    const dot = () => zAxis().querySelector<HTMLElement>('dl span[aria-hidden]')!
    /** Folder 1's card, its Pick on part pressed. */
    const startPicking = async (options?: OpenPageOptions) => {
      await openPage(options)
      openFolder()
      fireEvent.click(folder().getByRole('button', { name: 'Pick on part' }))
      expect(zAxis().dataset['clickTarget']).toBe('live')
    }

    it('backs out with Escape one step at a time: the pick, then the picking, the card staying (D-43)', async () => {
      await startPicking()
      await clickPart(facePick(3, side))
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(zAxis().dataset['clickTarget']).toBe('live')
      expect(within(zAxis()).getByText('+Z')).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(zAxis().dataset['clickTarget']).toBe('idle')
      expect(undoButton()).toBeDisabled()
    })

    it('closes by its ✕ with nothing picked, the picking ended with it', async () => {
      await startPicking()
      fireEvent.click(folder().getByRole('button', { name: 'Close' }))
      expect(card()).toBeNull()
      openFolder()
      expect(zAxis().dataset['clickTarget']).toBe('idle')
      expect(folder().queryByRole('button', { name: 'Set orientation' })).toBeNull()
    })

    it('flips the way picked, and Set orientation takes it flipped (D-51)', async () => {
      await startPicking()
      await clickPart(facePick(3, side))
      fireEvent.click(within(zAxis()).getByRole('button', { name: 'Flip' }))
      expect(within(zAxis()).getByText('Perpendicular to Region 3, flipped')).toBeInTheDocument()
      expect(viewer().ownArrows).toMatchObject([{ direction: { x: -1, y: 0, z: 0 } }])
      fireEvent.click(footerButton('Set orientation'))
      expect(within(zAxis()).getByText('−X')).toBeInTheDocument()
    })

    it('opens the setup that faces the way picked already, the picking ended (D-52)', async () => {
      // Folder 2 along +X, held as Folder 1 is: +X is its alone.
      const drawn = twoFolders()
      await startPicking({
        draft: {
          ...drawn,
          setups: drawn.setups.map((setup) => ({
            ...setup,
            workholding: drawn.setups[0]!.workholding,
          })),
        },
      })
      await clickPart(facePick(3, side))
      fireEvent.click(folder().getByRole('button', { name: 'Open Folder 2' }))
      expect(card()).toBeNull()
      const other = within(card('Folder 2')!)
      expect(other.getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe(
        'idle',
      )
      expect(other.queryByText(/^Perpendicular/)).toBeNull()
      expect(undoButton()).toBeDisabled()
    })

    it('asks for a flat or round face where the one clicked has no axis, keeping a pick (D-48)', async () => {
      await startPicking()
      await clickPart(facePick(4, null))
      expect(within(zAxis()).getByRole('status')).toHaveTextContent(
        'Pick a flat face or a round one.',
      )
      await clickPart(facePick(3, side))
      expect(within(zAxis()).queryByRole('status')).toBeNull()
      await clickPart(facePick(4, null))
      expect(within(zAxis()).getByText('Pick a flat face or a round one.')).toBeInTheDocument()
      expect(within(zAxis()).getByText('Perpendicular to Region 3')).toBeInTheDocument()
    })

    it('is put away while the plan is locked, and taken up again once it unlocks (D-48)', async () => {
      await startPicking()
      await clickPart(facePick(3, side))
      showPart(shown.part, true)
      expect(folder().getByText('+Z')).toBeInTheDocument()
      expect(folder().queryByRole('group', { name: 'Machine Z axis' })).toBeNull()
      expect(folder().queryByRole('button', { name: 'Set orientation' })).toBeNull()
      expect(viewer().ownArrows).toEqual([])
      showPart(shown.part, false)
      // The pick went; the picking is on again.
      expect(zAxis().dataset['clickTarget']).toBe('live')
      expect(footerButton('Set orientation')).toBeDisabled()
    })

    it('shows the colour the setup will have on its row once a face is picked (D-56)', async () => {
      await startPicking()
      expect(dot().style.backgroundColor).toBe('rgb(0, 0, 1)')
      await clickPart(facePick(3, side))
      expect(dot().style.backgroundColor).toBe('rgb(0, 0, 2)')
      fireEvent.click(footerButton('Set orientation'))
      expect(dot().style.backgroundColor).toBe('rgb(0, 0, 2)')
      expect(treeGlyphColor('Folder 1')).toBe('rgb(0, 0, 2)')
    })
  })

  it('stops picking a setup’s Z axis again when Undo takes the setup away', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, side))
    const card = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    // Its Z axis picked again in its card, nothing picked yet: Undo isn't held.
    fireEvent.click(card().getByText('Machine Z axis'))
    expect(card().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe(
      'live',
    )
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    // Nothing is left to pick for: the right column shows Inspect's prompt, and a face clicked
    // stages no pick.
    expect(screen.getByRole('region', { name: 'Feature' })).toBeInTheDocument()
    await clickPart(facePick(3, up))
    expect(screen.queryByText('Perpendicular to Region 3')).toBeNull()
    expect(viewer().ownArrows ?? []).toEqual([])
  })

  it('backs out with Escape one step at a time: the pick, then the picking (D-43)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, tilted))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByText('Click a face')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Setup 1 details' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Setup 1 details' })).toBeNull()
  })

  it('holds another box while a pick is staged, as the leave rule does (D-34)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, tilted))
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
    expect(screen.getByRole('region', { name: 'Setup 1 details' })).toBeInTheDocument()
    expect(screen.getByText('Confirm or Discard first.')).toBeInTheDocument()
  })

  it('moves the active folder with Alt+↑/↓ (D-43)', async () => {
    await openPage({ draft: twoFolders(), count: 3 })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    fireEvent.keyDown(window, { key: 'ArrowUp', altKey: true })
    await applyPlan()
    expect(foldersOf(stub.server).map((setup) => setup.id)).toEqual(['f2', 'f1'])
  })

  it('keeps regions in another frame with Keep Both, one setting for the page (D-36, workflow 8)', async () => {
    // The pocket's wall (2) is read from +X too, so Folder 2 reaches it (D-70).
    stub.model = {
      ...MODEL,
      features: [
        ...MODEL.features,
        { tag: 'sideWall', featureType: 'wall', regionIdxs: [2], machiningDirection: side },
      ],
    }
    await openPage({ draft: twoFolders(['c0ffee']), count: 3 })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    mode('Create/Edit')
    await clickPart(pick(2))
    fireEvent.click(box('Create/Edit').getByRole('button', { name: '1 overlap' }))
    expect(overlapsIn('Create/Edit')).toEqual(['Pocket (Folder 1)› to New feature'])
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
    expect(screen.getByRole('button', { name: 'Keep both' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // The same overlap, shared now rather than taken.
    expect(overlapsIn('Create/Edit')).toEqual(['Pocket (Folder 1)› to New feature'])
    expect(box('Create/Edit').queryByText(/loses/)).toBeNull()
    fireEvent.click(footerButton('Create feature'))
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
    expect(foldersOf(stub.server)[1]?.custom).toEqual([{ regions: [2], preparationId: 'prep-1' }])
  })

  it('replaces the folder box with a feature picked from a row, with a way back (D-28)', async () => {
    await openPage({ draft: draftOf(['c0ffee']), count: 3 })
    openFolder()
    expandFolder1()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Pocket' }))
    expect(card()).toBeNull()
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    // The folder stays active.
    expect(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' })).toHaveProperty(
      'checked',
      true,
    )
    fireEvent.click(within(featureSection()).getByRole('button', { name: '‹ Folder 1' }))
    expect(card()).toBeInTheDocument()
    // A click on the part goes back too, and does what the mode does.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Pocket' }))
    await clickPart(pick(1))
    expect(card()).toBeInTheDocument()
    expect(box('Adopt').getByText(staged('add', 'Face'))).toBeInTheDocument()
  })

  it('opens on the part’s details, shown while its row is pressed (D-28)', async () => {
    await openPage()
    expect(partDetails()).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Bracket' }))
    expect(partDetails()).toBeNull()
    expect(featurePrompt()).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Bracket' }))
    expect(partDetails()).toBeInTheDocument()
  })

  it('opens the Not machined list from the coverage bar in the right column, under the leave rule; Escape or a folder closes it', async () => {
    await openPage({ draft: twoFolders(), count: 3 })
    openFolder()
    await clickPart(pick(2))
    const list = () => screen.queryByRole('region', { name: /^Not machined ·/ })
    fireEvent.click(screen.getByRole('button', { name: 'Show the Not machined list' }))
    expect(list()).toBeNull()
    expect(box('Adopt').getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(box('Adopt').getByText(staged('add', 'Pocket'))).toBeInTheDocument()
    fireEvent.click(within(card()!).getByRole('button', { name: 'Discard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show the Not machined list' }))
    expect(list()).toBeInTheDocument()
    expect(card()).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(list()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show the Not machined list' }))
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    expect(list()).toBeNull()
    expect(card('Folder 2')).toBeInTheDocument()
  })

  it('lets a setup be reordered while something is staged: reordering doesn’t wait (D-34)', async () => {
    await openPage({ draft: twoFolders(), count: 3 })
    openFolder()
    await clickPart(pick(2))
    const layout = layOutRows({ 'job-1': 0, f1: 100, f2: 200 }, 'f2')
    try {
      await dragTo(
        screen
          .getAllByRole('button', { name: 'Folder 2' })
          .find((each) => each.hasAttribute('data-tree-row'))!,
        115,
        { y: 110 },
      )
    } finally {
      layout.mockRestore()
    }
    expect(discardButton()).not.toBeDisabled()
    expect(box('Adopt').queryByText('Confirm or Discard first.')).toBeNull()
    expect(box('Adopt').getByText(staged('add', 'Pocket'))).toBeInTheDocument()
  })

  it('lets go of a custom feature the feature box’s Leave to Toolpath takes, so the next one isn’t acted on', async () => {
    const draft: PlanDraft = {
      ...draftOf(),
      ...planOfFolders([
        {
          ...foldersOf(draftOf())[0]!,
          custom: [
            { regions: [1], preparationId: 'prep-1' },
            { regions: [5], preparationId: 'prep-1' },
          ],
        },
      ]),
    }
    await openPage({ draft })
    expandFolder1()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Face (custom)' }))
    expect(featureHeading(/^Face \(custom\)$/)).toBeInTheDocument()
    fireEvent.click(within(featureSection()).getByRole('button', { name: 'Leave to Toolpath' }))
    expect(within(planTree()).queryByRole('button', { name: 'Face (custom)' })).toBeNull()
    // The one after it, now in its place, isn't selected in its stead.
    expect(screen.queryByRole('heading', { name: /^Custom feature$/ })).toBeNull()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.custom).toEqual([{ regions: [5], preparationId: 'prep-1' }])
  })

  it('lights custom features picked together by their regions, which the viewer has no tag for', async () => {
    const draft: PlanDraft = {
      ...draftOf(['c0ffee']),
      ...planOfFolders([
        {
          ...foldersOf(draftOf(['c0ffee']))[0]!,
          custom: [{ regions: [5], preparationId: 'prep-1' }],
        },
      ]),
    }
    await openPage({ draft })
    expandFolder1()
    const treeButton = (name: string) =>
      within(planTree())
        .getAllByRole('button', { name })
        .find((each) => each.hasAttribute('data-tree-row'))!
    fireEvent.click(treeButton('Pocket'), { metaKey: true })
    fireEvent.click(treeButton('Custom feature'), { metaKey: true })
    expect(viewer().selection).toEqual(['c0ffee'])
    expect(viewer().pickedRegions).toEqual([5])
  })

  it('tags a row multi-touch with the other folders holding its regions, and says where a folder’s own features are stale (D-20, D-44)', async () => {
    const draft: PlanDraft = {
      ...twoFolders(['c0ffee']),
      ...planOfFolders([
        foldersOf(twoFolders(['c0ffee']))[0]!,
        {
          id: 'f2',
          name: 'Folder 2',
          direction: side,
          features: [],
          groups: [],
          custom: [{ regions: [3], preparationId: 'prep-0' }],
        },
      ]),
    }
    await openPage({ draft, count: 3 })
    expandFolder1()
    const f1 = within(document.querySelector<HTMLElement>('[data-setup-row="f1"]')!)
    expect(f1.getByText('multi-touch')).toBeInTheDocument()
    expect(f1.getByText('Also pinned to Folder 2')).toBeInTheDocument()
    expect(
      within(document.querySelector<HTMLElement>('[data-setup-row="f2"]')!).getByText(
        'Made on an older analysis: re-create it.',
      ),
    ).toBeInTheDocument()
  })

  it('edits no custom feature made on an older analysis, by its pencil or a click; its ✕ stays (D-44)', async () => {
    // Named for its nearest reading from +Z (D-25).
    readFiveFromUp()
    const draft: PlanDraft = {
      ...draftOf(),
      ...planOfFolders([
        {
          ...foldersOf(draftOf())[0]!,
          custom: [{ regions: [5], preparationId: 'prep-0' }],
        },
      ]),
    }
    await openPage({ draft, count: 3 })
    openFolder()
    expandFolder1()
    const f1 = within(document.querySelector<HTMLElement>('[data-setup-row="f1"]')!)
    expect(f1.queryByRole('button', { name: 'Edit Wall (custom)' })).toBeNull()
    expect(f1.getByRole('button', { name: 'Take Wall (custom) out' })).toBeInTheDocument()
    // Its region clicked in Create/Edit starts a selection rather than an edit.
    mode('Create/Edit')
    await clickPart(pick(5))
    expect(screen.queryByRole('group', { name: 'Editing' })).toBeNull()
    expect(
      box('Create/Edit')
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['Region 5'])
    fireEvent.keyDown(window, { key: 'Escape' })
    // Its feature box has no pencil either.
    fireEvent.click(f1.getByRole('button', { name: 'Wall (custom)' }))
    expect(within(featureSection()).queryByRole('button', { name: /^Edit in/ })).toBeNull()
  })
})

describe('region plans: refusals and what the plan spec can’t state', () => {
  const UNSTATED = 'Not on this part’s current analysis: pin it again.'
  /** Folder 1 with the pocket pinned and one custom feature of its own, on region 1: "Face (custom)". */
  const withCustom = (): PlanDraft => ({
    ...draftOf(['c0ffee']),
    ...planOfFolders([
      {
        ...foldersOf(draftOf(['c0ffee']))[0]!,
        custom: [{ regions: [1], preparationId: 'prep-1' }],
      },
    ]),
  })
  const refusedWith = (error: string) =>
    ({ ...PART, state: { kind: 'plan_failed', error }, plan: 'failed' }) as PartSummary
  const folderBlock = (id: string) =>
    within(document.querySelector<HTMLElement>(`[data-setup-row="${id}"]`)!)
  /** A row of Folder 1, the list item its name button is in. */
  const rowOf = (name: string) =>
    within(folderBlock('f1').getByRole('button', { name }).closest('li')!)

  it('marks the folder and row a refused plan spec names, in the page’s words, by the plan as applied (D-26)', async () => {
    await openPage({
      draft: withCustom(),
      part: refusedWith(
        'refused_plan_spec: 2 statements of the plan spec refused: setup 0: feature 1 reads as no feature; setup 0: holds region 1 exclusively, which no feature of its direction holds; and 2 more',
      ),
    })
    const banner = within(screen.getByRole('alert'))
    expect(banner.getByText('Folder 1: Face (custom) reads as no feature')).toBeInTheDocument()
    expect(
      banner.getByText(
        'Folder 1: holds region 1 exclusively, which no feature of its direction holds',
      ),
    ).toBeInTheDocument()
    // A clause naming no setup stays in the banner alone.
    expect(banner.getByText('and 2 more')).toBeInTheDocument()
    expect(screen.queryByText(/setup 0|feature 1/)).toBeNull()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    // The folder says what was refused of it; the custom feature's row, what was of it.
    expect(
      folderBlock('f1').getByText(
        'Holds region 1 exclusively, which no feature of its direction holds.',
      ),
    ).toBeInTheDocument()
    expect(rowOf('Face (custom)').getByText('Reads as no feature.')).toBeInTheDocument()
    expect(rowOf('Pocket').queryByText(/feature\.$/)).toBeNull()
    // Edits since don't move the places: the pocket, sent first, taken out, the row stays named.
    fireEvent.click(rowOf('Pocket').getByRole('button', { name: 'Take Pocket out' }))
    expect(rowOf('Face (custom)').getByText('Reads as no feature.')).toBeInTheDocument()
    // Show it selects the feature: its box shows it.
    fireEvent.click(rowOf('Face (custom)').getByRole('button', { name: 'Show it' }))
    expect(featureHeading(/^Face \(custom\)$/)).toBeInTheDocument()
  })

  it('keeps a setup’s own feature selected when a pin before it is taken out', async () => {
    await openPage({ draft: withCustom() })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    fireEvent.click(rowOf('Face (custom)').getByRole('button', { name: 'Face (custom)' }))
    expect(featureHeading(/^Face \(custom\)$/)).toBeInTheDocument()
    // The pocket, stated first, goes: the custom feature's place, and so its key, moves.
    fireEvent.click(rowOf('Pocket').getByRole('button', { name: 'Take Pocket out' }))
    await waitFor(() => expect(featureHeading(/^Face \(custom\)$/)).toBeInTheDocument())
  })

  it('names a refused piece as its row is named, its regions added where two read the same (D-83, D-84)', async () => {
    const draft: PlanDraft = {
      ...draftOf(['c0ffee']),
      ...planOfFolders([
        {
          ...foldersOf(draftOf(['c0ffee']))[0]!,
          custom: [
            { regions: [1], preparationId: 'prep-1' },
            { regions: [6], preparationId: 'prep-1' },
          ],
        },
      ]),
    }
    await openPage({
      draft,
      part: refusedWith(
        'refused_plan_spec: 1 statement of the plan spec refused: setup 0: feature 2 reads as no feature',
      ),
    })
    const banner = within(screen.getByRole('alert'))
    expect(
      banner.getByText('Folder 1: Face (custom) · region 6 reads as no feature'),
    ).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    expect(rowOf('Face (custom) · region 6').getByText('Reads as no feature.')).toBeInTheDocument()
    expect(rowOf('Face (custom) · region 1').queryByText('Reads as no feature.')).toBeNull()
  })

  it('marks a refused feature in each folder the Engine names, its row’s Show it selecting it (D-26, workflow 10)', async () => {
    const draft: PlanDraft = {
      ...withCustom(),
      ...planOfFolders([
        foldersOf(withCustom())[0]!,
        {
          id: 'f2',
          name: 'Folder 2',
          direction: side,
          features: ['slot'],
          groups: [],
          custom: [{ regions: [5], preparationId: 'prep-1' }],
        },
      ]),
    }
    await openPage({
      draft,
      part: refusedWith(
        'refused_plan_spec: 2 statements of the plan spec refused: setup 0: feature 1 reads as no feature; setup 1: feature 1 reads as no feature',
      ),
    })
    const banner = within(screen.getByRole('alert'))
    expect(banner.getByText('Folder 1: Face (custom) reads as no feature')).toBeInTheDocument()
    expect(banner.getByText('Folder 2: Custom feature reads as no feature')).toBeInTheDocument()
    expect(screen.queryByText(/setup \d|feature 1/)).toBeNull()
    // Folded, each folder is outlined for its row; why is said on the row alone.
    const folderRow = (id: string) => document.querySelector(`[data-folder-row="${id}"]`)
    expect(folderRow('f1')).toHaveClass('ring-danger')
    expect(folderRow('f2')).toHaveClass('ring-danger')
    expect(within(planTree()).queryByText('Reads as no feature.')).toBeNull()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 2' }))
    expect(within(planTree()).getAllByText('Reads as no feature.')).toHaveLength(2)
    expect(rowOf('Face (custom)').getByText('Reads as no feature.')).toBeInTheDocument()
    expect(rowOf('Pocket').queryByText('Reads as no feature.')).toBeNull()
    const f2Row = within(
      folderBlock('f2').getByRole('button', { name: 'Custom feature' }).closest('li')!,
    )
    expect(f2Row.getByText('Reads as no feature.')).toBeInTheDocument()
    fireEvent.click(f2Row.getByRole('button', { name: 'Show it' }))
    expect(featureHeading(/^Custom feature$/)).toBeInTheDocument()
    expect(orangeRegions()).toEqual([5])
  })

  it('says on the folder and on the row a refused region the part doesn’t have (D-26)', async () => {
    await openPage({
      draft: withCustom(),
      part: refusedWith(
        'refused_plan_spec: 2 statements of the plan spec refused: setup 0: names region 99, which this part does not have; setup 0: feature 1 names region 99, which this part does not have',
      ),
    })
    const banner = within(screen.getByRole('alert'))
    expect(
      banner.getByText('Folder 1: names region 99, which this part does not have'),
    ).toBeInTheDocument()
    expect(
      banner.getByText('Folder 1: Face (custom) names region 99, which this part does not have'),
    ).toBeInTheDocument()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    const said = 'Names region 99, which this part does not have.'
    // Once for the folder, once for its row.
    expect(folderBlock('f1').getAllByText(said)).toHaveLength(2)
    expect(rowOf('Face (custom)').getByText(said)).toBeInTheDocument()
    expect(rowOf('Pocket').queryByText(said)).toBeNull()
  })

  it('marks a pin the part’s analysis doesn’t have, which the plan can’t state', async () => {
    await openPage({ draft: draftOf(['c0ffee', 'gone']) })
    openFolder()
    expect(folderBlock('f1').getAllByText(UNSTATED)).toHaveLength(1)
    expect(rowOf('Pocket').queryByText(UNSTATED)).toBeNull()
  })

  it('takes custom features and pins picked together out on Delete, one step Undo takes back', async () => {
    const draft: PlanDraft = {
      ...withCustom(),
      ...planOfFolders([
        {
          ...foldersOf(withCustom())[0]!,
          custom: [
            { regions: [1], preparationId: 'prep-1' },
            { regions: [5], preparationId: 'prep-1' },
          ],
        },
      ]),
    }
    await openPage({ draft })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    const rows = () =>
      folderBlock('f1')
        .getAllByRole('button')
        .filter((each) => each.hasAttribute('data-tree-row'))
        .map((each) => each.textContent)
    const held = ['Pocket', 'Face (custom)', 'Custom feature']
    held.forEach((name) =>
      fireEvent.click(rowOf(name).getByRole('button', { name }), { metaKey: true }),
    )
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(rows()).toEqual(['Folder 1'])
    fireEvent.click(undoButton())
    expect(rows()).toEqual(['Folder 1', ...held])
  })

  describe('a part with no preparationId (D-39)', () => {
    beforeEach(() => {
      stub.model = { ...MODEL, preparationId: undefined } as unknown as typeof MODEL
    })

    it('has no pencil on a row, though its ✕ stays', async () => {
      await openPage({ draft: draftOf(['c0ffee']), count: 3 })
      openFolder()
      expect(within(planTree()).queryByRole('button', { name: 'Edit Pocket' })).toBeNull()
      expect(
        within(planTree()).getByRole('button', { name: 'Take Pocket out' }),
      ).toBeInTheDocument()
    })

    it('words its folder card without the plan spec’s field names', async () => {
      await openPage({ draft: draftOf(['c0ffee']), count: 3 })
      openFolder()
      const card = screen.getByRole('region', { name: 'Folder 1 details' })
      // Create/Edit is off, and no line explains it.
      expect(within(card).getByRole('button', { name: 'Create/Edit' })).toBeDisabled()
      expect(card).not.toHaveTextContent(
        /Analyzed before region plans|planSpec|setups\[|preparationId/,
      )
    })

    const chooseFace = () =>
      fireEvent.click(
        within(screen.getByRole('menu', { name: 'Region 3 is in 2 features' })).getByRole(
          'menuitem',
          { name: /^Face/ },
        ),
      )

    /** Folder 1 holding Folder A, with the pocket pinned, and Folder B, empty: both cut from +Z. */
    const twoInOne = (): PlanDraft => ({
      ...draftOf(),
      ...planOfFolders([
        { id: 'g1', name: 'Folder A', direction: up, features: ['c0ffee'] },
        { id: 'g2', name: 'Folder B', direction: up, features: [] },
      ]),
    })
    /** Folder A and Folder B's pins, as applied. */
    const pinsByFolder = () =>
      foldersOf(stub.server).map((setup) => [setup.name, setup.features, setup.custom])

    it('keeps an overlapping pin in both folders, pinned by Pin to…, neither trimmed', async () => {
      await openPage({ draft: twoInOne(), count: 3 })
      await clickPart(pick(3))
      chooseFace()
      fireEvent.click(within(featureSection()).getByRole('button', { name: /^Pin to/ }))
      fireEvent.click(await screen.findByRole('menuitem', { name: /Pin to Folder B/ }))
      await applyPlan()
      expect(pinsByFolder()).toEqual([
        ['Folder A', ['c0ffee'], undefined],
        ['Folder B', ['floor'], undefined],
      ])
    })

    it('keeps an overlapping pin in both folders, pinned by Adopt, and points at no Create/Edit (D-23)', async () => {
      await openPage({ draft: twoInOne(), count: 3 })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder B active' }))
      const adopt = () => within(screen.getByRole('group', { name: 'Adopt' }))
      // +Z reaches no feature's face 5: said, not pointed at a Create/Edit (D-70).
      await clickPart(pick(5))
      expect(screen.getByText('Not accessible from this direction.')).toBeInTheDocument()
      expect(adopt().queryByText(/Create\/Edit/)).toBeNull()
      await clickPart(pick(3))
      chooseFace()
      expect(adopt().getByText(staged('add', 'Face'))).toBeInTheDocument()
      expect(adopt().queryByText(/loses|leaves/)).toBeNull()
      fireEvent.click(footerButton('Confirm'))
      await applyPlan()
      expect(pinsByFolder()).toEqual([
        ['Folder A', ['c0ffee'], undefined],
        ['Folder B', ['floor'], undefined],
      ])
    })

    it('ignores a whole feature from the tray, leaving a pin it overlaps whole', async () => {
      await openPage({ draft: draftOf(['c0ffee']), count: 3 })
      fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
      await clickPart(pick(3))
      chooseFace()
      fireEvent.click(footerButton('Ignore 1 region'))
      await applyPlan()
      expect(foldersOf(stub.server)[0]?.features).toEqual(['c0ffee'])
      expect(foldersOf(stub.server)[0]?.custom).toBeUndefined()
      expect(stub.server?.done).toEqual([3])
    })
  })
})

describe('Review Plan’s results, of the run the part is at', () => {
  it('ends the wait when Request plan has nothing to wait for: no loader left for good', async () => {
    await openPage({ part: CHANGED, draft: { ...draftOf(), changed: true }, stage: 'review' })
    let answer: (value: unknown) => void = () => undefined
    stub.recalculate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }) as never,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Request plan' }))
    // The ask out: the last results go, and nothing is picked or approved from them.
    expect(resultsTree()).toBeNull()
    expect(viewer().onPickFeature).toBeUndefined()
    expect(action('Approve Plan')).toBeDisabled()
    // Toolpath had a plan of these inputs already: the summary stays as it was, the wait ends.
    await act(async () => answer('available'))
    await waitFor(() => expect(resultsTree()).not.toBeNull())
    expect(action('Approve Plan')).not.toBeDisabled()
  })

  it('says a failed read of the folders, with Retry, as a new run lands', async () => {
    await openPage({ stage: 'review' })
    stub.draftRead = Promise.reject(new Error('offline'))
    stub.draftRead.catch(() => undefined)
    showPart({ ...PART, resultsVersion: 'job-2' })
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the plan’s setups.')
    expect(resultsTree()).toBeNull()
    expect(action('Approve Plan')).toBeDisabled()
    stub.draftRead = null
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(resultsTree()).not.toBeNull())
  })

  it('says why Toolpath left a feature out, in the list and the feature’s details, of its exact tag only', async () => {
    const plan = {
      ...PLAN,
      issues: [
        {
          kind: 'OutOfPlay',
          area: 10,
          regionCount: 1,
          features: [
            {
              featureTag: 'SLOT',
              cause: 'ToolsRefused',
              owed: ['Finish'],
              rejections: ['ClearanceAtSharpCorner'],
            },
          ],
          unattributedRegionCount: 0,
        },
      ],
    } as EnginePlan
    await openList({ plan })
    // Grouped by Toolpath's cause, the fix said once over it; the line says the limit no tool met.
    const refused = within(panel()).getByRole('region', { name: 'No tool in your libraries fits' })
    expect(refused).toHaveTextContent('Round its inside corners in the CAD model')
    expect(refused).toHaveTextContent('sharp corner too tight')
    // The pocket, which Toolpath says nothing of, keeps what the plan did with it.
    expect(within(panel()).getByRole('region', { name: 'Left out of the plan' })).toHaveTextContent(
      /^Left out of the plan/,
    )
    await clickPart(pick(4))
    // The details say it too, and what to change.
    const note = within(featureSection()).getByRole('note', {
      name: 'No tool fits',
    })
    expect(descriptionOf(note)).toHaveTextContent(
      /^No tool in your libraries fits · sharp corner too tight\. /,
    )
    expect(descriptionOf(note)).toHaveTextContent(/Round its inside corners in the CAD model/)
  })
})

describe('Review Plan’s results, read: review fixes', () => {
  it('shows a plan with the times priced of it, though they carry a job of their own', async () => {
    // Times stamped with their own job, the plan read with its: one run, by plan.
    await openPage({
      stage: 'review',
      estimate: { ...ACCEPTED, artifactRun: { planId: 'plan-1', jobId: 'times-job' } },
    })
    expect(resultsTree()).not.toBeNull()
    expect(screen.queryByText(/different calculations/)).toBeNull()
  })

  it('refuses the lanes’ move on to Estimate while the results are read, as Approve Plan does', async () => {
    stub.plan = PLAN
    stub.server = draftOf()
    stub.estimate = null
    render(page(false, { ...PART, stage: 'review' }))
    await waitFor(() => expect(stub.handle).not.toBeNull())
    await expect(stub.handle!.beforeConfirm()).rejects.toThrow(
      'The plan and its checks are still being read',
    )
    await expectGreyed(action('Approve Plan'), 'The plan and its checks are still being read')
  })
})

describe('the Not machined list says how to get each one machined', () => {
  it('says where a feature left out could be machined from, under its open line, with no edit to press', async () => {
    await openList()
    // The slot, cut from +X, which no folder faces: Toolpath left it out.
    const slot = rows().find((row) => /^Open pocket/.test(row.textContent))!
    fireEvent.click(slot)
    // Its own way, under its open line: the direction is its own.
    const fix = within(slot.closest('li')!).getByRole('group', { name: 'How to fix' })
    expect(fix).toHaveTextContent(/could machine it from .+ but left it out/)
    expect(within(fix).queryByRole('button')).toBeNull()
    // Nothing moves: the list is a worklist to read.
    expect(stub.move).not.toHaveBeenCalled()
  })

  it('says a folder’s own feature Toolpath planned but cut nothing for is planned, not left out', async () => {
    // Folder 1 holds 2 and 3 as its own; Toolpath read them as a wall, took it on and cut nothing.
    const draft: PlanDraft = {
      ...draftOf(['planned']),
      ...planOfFolders([
        {
          ...foldersOf(draftOf(['planned']))[0]!,
          custom: [{ regions: [2, 3], preparationId: 'prep-1' }],
        },
      ]),
    }
    const plan: EnginePlan = {
      ...planOf([{ ...PLAN.setups[0]!, unmachined: ['wallT'] }]),
      trimmedFeatures: [
        {
          featureTag: 'wallT',
          featureType: 'wall',
          machiningDirection: up,
          regionIdxs: [2, 3],
          fromFeatureTag: 'c0ffee',
        },
      ],
    }
    await openList({ draft, plan })
    // Listed under the report's pocket, whose face it is: Toolpath named the wall it trimmed.
    expect(rows().map((each) => each.textContent)).toContain('Pocket')
    const fixes = within(panel())
      .getAllByRole('group', { name: 'How to fix' })
      .map((each) => each.textContent)
    expect(fixes).toContainEqual(expect.stringMatching(/^Try machining it from another direction/))
    expect(fixes).not.toContainEqual(expect.stringMatching(/faces its way/))
  })

  it('says once over its group what to change where the tools could not reach', async () => {
    const plan = {
      ...PLAN,
      issues: [
        {
          kind: 'OutOfPlay',
          area: 10,
          regionCount: 1,
          features: [
            {
              featureTag: 'slot',
              cause: 'ToolsRefused',
              owed: ['Rough', 'Finish'],
              rejections: ['StickoutTooLong'],
            },
          ],
        },
      ],
    } as EnginePlan
    await openList({ plan })
    const refused = within(panel()).getByRole('region', { name: 'No tool in your libraries fits' })
    const fix = within(refused).getByRole('group', { name: 'How to fix' })
    expect(fix).toHaveTextContent(/^Allow longer tools/)
    expect(
      within(panel()).queryByRole('button', {
        name: /^(Tool library|Machine from|Pin to|Ignore faces|Let Toolpath)/,
      }),
    ).toBeNull()
  })
})

describe('Review Plan reads a face as the plan has it', () => {
  // A wall read from +X, which no setup of the plan faces, shares the planned face 1 and is larger.
  const withCandidate = {
    ...MODEL,
    features: [
      ...MODEL.features,
      { tag: 'sideWall', featureType: 'wall', regionIdxs: [1, 4, 5], machiningDirection: side },
    ],
  }

  it('selects the feature the plan cuts there, offering no reading from a direction it does not use', async () => {
    stub.model = withCandidate
    // Faces 4 and 5 gather under the wall that would machine them, the pocket's apart.
    await openPage({ stage: 'review', count: 2 })
    await clickPart(pick(1))
    expect(viewer().selection).toEqual(['planned'])
    expect(
      within(featureSection()).queryByRole('group', { name: 'Features on this face' }),
    ).toBeNull()
    expect(featureHeading(/^Face/)).toBeInTheDocument()
  })
})

describe('the Plan page’s tours, from Help', () => {
  let laidOut: { mockRestore: () => void }
  beforeEach(() => {
    withHelp = true
    stub.toolbar = true
    // jsdom lays nothing out: every element is given a box, as in a browser.
    laidOut = vi
      .spyOn(Element.prototype, 'getClientRects')
      .mockImplementation(() => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList)
  })
  afterEach(() => laidOut.mockRestore())

  /** Help's Tour item, with its menu opened first. */
  const tourItem = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    return screen.findByRole('menuitem', { name: /Tour this page/ })
  }
  /** Start the page's tour from Help: its first step, by its title, with focus on its Next. */
  const startTour = async (title: string) => {
    await userEvent.click(await tourItem())
    const step = await screen.findByRole('dialog', { name: title })
    await waitFor(() =>
      expect(document.activeElement).toBe(within(step).getByRole('button', { name: 'Next' })),
    )
    return step
  }
  /** Walk on from a step by Next, to the step titled `title`, counted `count`. */
  const next = async (from: HTMLElement, title: string, count: string) => {
    fireEvent.click(within(from).getByRole('button', { name: 'Next' }))
    const step = await screen.findByRole('dialog', { name: title })
    expect(within(step).getByText(count)).toBeInTheDocument()
    return step
  }
  const anchor = (name: string) => document.querySelector<HTMLElement>(`[data-tour="${name}"]`)
  /** Walk a tour from its first step to Done, each step by its title, counted among them. */
  const walk = async (titles: ReadonlyArray<string>) => {
    let step = await startTour(titles[0]!)
    expect(within(step).getByText(`1 of ${titles.length}`)).toBeInTheDocument()
    for (const [index, title] of titles.slice(1).entries()) {
      step = await next(step, title, `${index + 2} of ${titles.length}`)
    }
    fireEvent.click(within(step).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }

  /** The Plan Part tour's steps, as a part with a folder shows them. */
  const PLAN_PART_STEPS = [
    'Add setup',
    'Setup Z',
    'Selection Mode',
    'Create feature',
    'Toolpath Decides and Ignore',
    'Apply and Review',
  ]
  /** Add setup's box, for the Z axis of the setup it adds: Setup 2, beside Folder 1. */
  const aimBox = () => screen.queryByRole('region', { name: 'Setup 1 details' })
  const folderRadio = () =>
    within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Folder 1 active' })
  const modeShown = () =>
    ['Adopt', 'Create/Edit'].find(
      (name) => screen.queryByRole('button', { name })?.getAttribute('aria-pressed') === 'true',
    ) ?? null
  /** What the page has asked of the server so far, beyond its reads: moves and runs. */
  const asks = () => [stub.move, stub.recalculate, stub.retry].map((ask) => ask.mock.calls.length)
  /** Since `before`: nothing edited, held, saved or sent — the draft as the server has it, no ask. */
  const expectUntouched = (before: { server: PlanDraft; asks: Array<number> }) => {
    expectNothingHeld()
    expect(undoButton()).toBeDisabled()
    expect(stub.server).toEqual(before.server)
    expect(readPlanEdits('p1')).toBeNull()
    expect(asks()).toEqual(before.asks)
  }

  it('opens a setup for the folder card’s steps, never a group: a group has no Selection Mode', async () => {
    await openPage({
      draft: {
        ...draftOf(),
        ...planOfFolders(foldersOf(draftOf())),
      },
    })
    const count = (at: number) => `${at} of ${PLAN_PART_STEPS.length}`
    let step = await startTour('Add setup')
    step = await next(step, 'Setup Z', count(2))
    await next(step, 'Selection Mode', count(3))
    expect(folderCard()).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Finishing details' })).toBeNull()
    expect(anchor('plan-mode')).not.toBeNull()
  })

  it('walks Plan Part, opening the first folder for its card’s steps and Create/Edit for picking, then puts the page back', async () => {
    await openPage()
    const before = { server: structuredClone(stub.server!), asks: asks() }
    expect(folderCard()).toBeNull()
    expect(folderRadio().checked).toBe(false)
    const of = PLAN_PART_STEPS.length
    let step = await startTour('Add setup')
    expect(within(step).getByText(`1 of ${of}`)).toBeInTheDocument()
    expect(anchor('plan-add')?.contains(screen.getByRole('button', { name: 'Add setup' }))).toBe(
      true,
    )
    // Nothing is opened until a step shows what it opens.
    expect(folderCard()).toBeNull()
    expect(aimBox()).toBeNull()
    step = await next(step, 'Setup Z', `2 of ${of}`)
    // Add setup's box, as its button opens it, nothing picked: the tour adds no setup.
    expect(aimBox()?.contains(anchor('plan-aim'))).toBe(true)
    expect(anchor('plan-aim')).toHaveTextContent('Click a face')
    expect(footerButton('Add setup')).toBeDisabled()
    step = await next(step, 'Selection Mode', `3 of ${of}`)
    // The setup is opened as its row would open it: its card, the box gone.
    expect(aimBox()).toBeNull()
    expect(folderRadio().checked).toBe(true)
    expect(folderCard()?.contains(anchor('plan-mode'))).toBe(true)
    expect(modeShown()).toBe('Adopt')
    step = await next(step, 'Create feature', `4 of ${of}`)
    // Create/Edit shown, its staging box empty: the tour picks nothing.
    expect(modeShown()).toBe('Create/Edit')
    expect(anchor('plan-staging')).toBe(screen.getByRole('group', { name: 'Create/Edit' }))
    expect(anchor('plan-staging')).toHaveTextContent('No regions selected yet.')
    expect(footerButton('Create feature')).toBeDisabled()
    step = await next(step, 'Toolpath Decides and Ignore', `5 of ${of}`)
    step = await next(step, 'Apply and Review', `6 of ${of}`)
    // Nothing is held, so the way on is Review: the place Apply takes once edits are.
    expect(
      within(anchor('plan-apply')!).getByRole('button', { name: 'Review' }),
    ).toBeInTheDocument()
    fireEvent.click(within(step).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // As it was: no folder or box open, and Adopt again once one is.
    expect(folderCard()).toBeNull()
    expect(aimBox()).toBeNull()
    expect(folderRadio().checked).toBe(false)
    expectUntouched(before)
    openFolder()
    expect(modeShown()).toBe('Adopt')
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Help' })),
    )
  })

  it('puts the page back as it was when skipped part way: the Ignore box open, nothing held', async () => {
    await openPage()
    const before = { server: structuredClone(stub.server!), asks: asks() }
    fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
    expect(screen.getByRole('region', { name: 'Ignore' })).toBeInTheDocument()
    let step = await startTour('Add setup')
    step = await next(step, 'Setup Z', `2 of ${PLAN_PART_STEPS.length}`)
    step = await next(step, 'Selection Mode', `3 of ${PLAN_PART_STEPS.length}`)
    step = await next(step, 'Create feature', `4 of ${PLAN_PART_STEPS.length}`)
    // The folder's card in the Ignore box's place, in Create/Edit.
    expect(screen.queryByRole('region', { name: 'Ignore' })).toBeNull()
    expect(modeShown()).toBe('Create/Edit')
    fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('region', { name: 'Ignore' })).toBeInTheDocument()
    expect(folderCard()).toBeNull()
    expect(folderRadio().checked).toBe(false)
    expectUntouched(before)
    openFolder()
    expect(modeShown()).toBe('Adopt')
  })

  it('closes Add folder’s box it opened when skipped there, but not over a face picked in it', async () => {
    await openPage()
    const before = { server: structuredClone(stub.server!), asks: asks() }
    let step = await startTour('Add setup')
    step = await next(step, 'Setup Z', `2 of ${PLAN_PART_STEPS.length}`)
    expect(aimBox()).not.toBeNull()
    fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(aimBox()).toBeNull()
    expectUntouched(before)
    // A face picked while the step shows is the person's own pick: the box stays, holding it (D-34).
    step = await startTour('Add setup')
    step = await next(step, 'Setup Z', `2 of ${PLAN_PART_STEPS.length}`)
    // One of the part's own directions: in the tour's box a pick waits for Confirm, nothing added.
    await clickPart(facePick(3, side))
    expect(within(aimBox()!).getByRole('button', { name: 'Flip' })).toBeInTheDocument()
    fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(within(aimBox()!).getByText('Perpendicular to Region 3')).toBeInTheDocument()
    // Nothing added to the plan or asked of Toolpath: the pick is the person's, held for Confirm.
    expect(undoButton()).toBeDisabled()
    expect(stub.server).toEqual(before.server)
    expect(asks()).toEqual(before.asks)
  })

  it('adds a setup at once from a face picked in Add setup’s card the person opened before the tour (D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await next(await startTour('Add setup'), 'Setup Z', `2 of ${PLAN_PART_STEPS.length}`)
    // The card is the person's, not the tour's: a face along an analyzed direction adds at once.
    await clickPart(facePick(3, side))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    expect(undoButton()).not.toBeDisabled()
  })

  it('keeps Add folder’s box open after the tour where it was open before it', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    expect(aimBox()).not.toBeNull()
    // Every step walked: the folder's own steps close the box, and the end opens it again.
    await walk(PLAN_PART_STEPS)
    expect(aimBox()).not.toBeNull()
    expect(folderCard()).toBeNull()
  })

  it('keeps the settings held on Add setup’s card through the tour, its box opened again by a step (D-90)', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const held = () => within(aimBox()!).getByRole('combobox', { name: 'Workholding' })
    fireEvent.click(held())
    fireEvent.click(await screen.findByRole('option', { name: 'None' }))
    let step = await startTour('Add setup')
    step = await next(step, 'Setup Z', `2 of ${PLAN_PART_STEPS.length}`)
    // The open setup's step closes the card; back at Setup Z the tour opens a box of its own.
    step = await next(step, 'Selection Mode', `3 of ${PLAN_PART_STEPS.length}`)
    expect(aimBox()).toBeNull()
    fireEvent.click(within(step).getByRole('button', { name: 'Back' }))
    step = await screen.findByRole('dialog', { name: 'Setup Z' })
    expect(within(aimBox()!).getByRole('combobox', { name: 'Workholding' })).toHaveTextContent(
      'Vise',
    )
    fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // The card left as the tour started, its workholding as held.
    expect(held()).toHaveTextContent('None')
  })

  describe('keeps the card of a setup the person adds during the tour open as it ends (D-90)', () => {
    const newCard = () => within(aimBox()!)
    const holding = () => newCard().getByRole('combobox', { name: 'Workholding' })
    /** Add setup opened by the person, its workholding held as None, then the tour at Setup Z. */
    const holdThenTour = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      fireEvent.click(holding())
      fireEvent.click(await screen.findByRole('option', { name: 'None' }))
      const step = await startTour('Add setup')
      return next(step, 'Setup Z', `2 of ${PLAN_PART_STEPS.length}`)
    }
    const skip = async (step: HTMLElement) => {
      fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
    /** Setup 1 open on its card, its clicks `section`'s: not Add setup's again, for a Setup 2. */
    const expectKept = (section: string) => {
      expect(screen.queryByRole('region', { name: 'Setup 2 details' })).toBeNull()
      expect(
        within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
          .checked,
      ).toBe(true)
      expect(newCard().getByRole('group', { name: section }).dataset['clickTarget']).toBe('live')
      expect(holding()).toHaveTextContent('None')
    }

    it('added at once, by a flat face', async () => {
      await openPage()
      const step = await holdThenTour()
      await clickPart(facePick(3, side))
      await skip(step)
      expectKept('Selection Mode')
    })

    it('added by Add setup, a hole waiting for it', async () => {
      await openPage()
      const step = await holdThenTour()
      await clickPart(facePick(3, side, 'round'))
      fireEvent.click(newCard().getByRole('button', { name: 'Add setup' }))
      await skip(step)
      expectKept('Selection Mode')
    })

    it('added by Create/Edit pressed, the mode kept too', async () => {
      await openPage()
      const step = await holdThenTour()
      await clickPart(facePick(3, side, 'round'))
      fireEvent.click(newCard().getByRole('button', { name: 'Create/Edit' }))
      await skip(step)
      expectKept('Selection Mode')
      expect(modeShown()).toBe('Create/Edit')
    })

    it('added by a click in Frames, a 3+2 setup', async () => {
      stub.machines = [machine('dmu', 'DMU 50', ['3axis', '3+2'], 90)]
      const drawn = draftOf()
      await openPage({
        draft: {
          ...drawn,
          setups: drawn.setups.map((setup) => ({
            ...setup,
            machineProfileId: 'dmu',
            process: '3+2' as const,
          })),
        },
      })
      openFolder()
      const step = await holdThenTour()
      await clickPart(facePick(3, side, 'round'))
      fireEvent.click(newCard().getByRole('group', { name: 'Frames' }))
      await skip(step)
      expectKept('Frames')
    })

    it('added in the box the tour opened, walked on to the end', async () => {
      await openPage()
      let step = await next(
        await startTour('Add setup'),
        'Setup Z',
        `2 of ${PLAN_PART_STEPS.length}`,
      )
      await clickPart(facePick(3, side))
      fireEvent.click(newCard().getByRole('button', { name: 'Add setup' }))
      for (const [index, title] of PLAN_PART_STEPS.slice(2).entries()) {
        step = await next(step, title, `${index + 3} of ${PLAN_PART_STEPS.length}`)
      }
      fireEvent.click(within(step).getByRole('button', { name: 'Done' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(folderCard()).toBeNull()
      expect(newCard().getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget']).toBe(
        'live',
      )
      // Create/Edit was the tour's, for its step: put back.
      expect(modeShown()).toBe('Adopt')
    })

    it('but, the setup undone, opens Add setup again with the settings held on it', async () => {
      await openPage()
      const step = await holdThenTour()
      await clickPart(facePick(3, side))
      fireEvent.click(undoButton())
      await skip(step)
      expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
      expect(newCard().getByRole('button', { name: 'Add setup' })).toBeDisabled()
      expect(holding()).toHaveTextContent('None')
    })
  })

  /** The tour walked on to `title`, the second step or later. */
  const tourAt = async (title: string) => {
    let step = await startTour('Add setup')
    step = await next(step, 'Setup Z', `2 of ${PLAN_PART_STEPS.length}`)
    if (title === 'Selection Mode') {
      step = await next(step, title, `3 of ${PLAN_PART_STEPS.length}`)
    }
    return step
  }
  const addedAtOnce = () =>
    within(planTree()).queryByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
      ?.checked

  it('adds a setup at once from Add setup pressed by the person while the tour shows another step (D-90)', async () => {
    await openPage()
    await tourAt('Selection Mode')
    // The person's own Add setup: the tour opened none at this step.
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, side))
    expect(addedAtOnce()).toBe(true)
  })

  it('adds a setup at once from Add setup the person opens again over the tour’s box (D-90)', async () => {
    await openPage()
    await tourAt('Setup Z')
    expect(aimBox()).not.toBeNull()
    // Pick a face pressed closes the tour's box; Add setup then opens the person's own.
    fireEvent.click(screen.getByRole('button', { name: 'Pick a face' }))
    expect(aimBox()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, side))
    expect(addedAtOnce()).toBe(true)
  })

  it('leaves out the folder card’s steps with no folder, pointing at the buttons that add one', async () => {
    await openPage({
      mountAt: 'setup',
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    const add = anchor('plan-add')!
    for (const name of ['Auto plan', 'Add setup']) {
      expect(within(add).getByRole('button', { name })).toBeInTheDocument()
    }
    expect(document.querySelectorAll('[data-tour="plan-add"]')).toHaveLength(1)
    // No setup: an empty tree under the part, no row of an implied job.
    expect(document.querySelectorAll('[data-folder-row]')).toHaveLength(0)
    // No setup to open: its card's two steps are left out.
    await walk(['Add setup', 'Setup Z', 'Toolpath Decides and Ignore', 'Apply and Review'])
  })

  it('closes Add folder’s box it opened once a later step shows, but not over a face picked in it', async () => {
    await openPage({
      mountAt: 'setup',
      plan: PLAN_WITH_SIDE,
      count: 2,
      draft: { ...draftOf(), ...planOfFolders([]) },
    })
    const before = { server: structuredClone(stub.server!), asks: asks() }
    // With no folder, the box is for Folder 1, and no folder step comes after it to close it.
    const box = () => screen.queryByRole('region', { name: 'Setup 1 details' })
    let step = await startTour('Add setup')
    step = await next(step, 'Setup Z', '2 of 4')
    expect(box()).not.toBeNull()
    await next(step, 'Toolpath Decides and Ignore', '3 of 4')
    await waitFor(() => expect(box()).toBeNull())
    fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expectUntouched(before)
    // A face picked while the step shows is the person's own pick: the box stays, holding it (D-34).
    step = await startTour('Add setup')
    step = await next(step, 'Setup Z', '2 of 4')
    // One of the part's own directions: in the tour's box a pick waits for Confirm, nothing added.
    await clickPart(facePick(3, side))
    await next(step, 'Toolpath Decides and Ignore', '3 of 4')
    expect(within(box()!).getByText('Perpendicular to Region 3')).toBeInTheDocument()
    // Nothing added to the plan or asked of Toolpath: the pick is the person's, held for Confirm.
    expect(undoButton()).toBeDisabled()
    expect(stub.server).toEqual(before.server)
    expect(asks()).toEqual(before.asks)
  })

  it('never lets staged work go: with something staged, it opens no folder and leaves it staged', async () => {
    await openPage()
    openFolder()
    await clickPart(pick(2))
    const adopt = () => within(screen.getByRole('group', { name: 'Adopt' }))
    expect(adopt().getByText(staged('add', 'Pocket'))).toBeInTheDocument()
    await walk(['Add setup', 'Toolpath Decides and Ignore', 'Apply and Review'])
    // Still staged, in the folder it was staged in, nudged by nothing.
    expect(adopt().getByText(staged('add', 'Pocket'))).toBeInTheDocument()
    expect(screen.queryByText('Confirm or Discard first.')).toBeNull()
    expect(footerButton('Confirm')).not.toBeDisabled()
    expect(folderRadio().checked).toBe(true)
  })

  it('walks Review Plan: a setup opened, one Toolpath added, the Not machined list shown, the rules; then closes them', async () => {
    await openPage({ stage: 'review', plan: PLAN_WITH_SIDE, count: 2 })
    const setupOpen = () =>
      resultsTree()!.querySelector('[data-setup-row] > div > button[aria-pressed="true"]')
    expect(setupOpen()).toBeNull()
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
    expect(document.querySelector('[data-added-folder]')).toHaveTextContent('added')
    // The person's own view, which no step changes (D-77).
    chooseView('Rules')
    let step = await startTour('Setups')
    expect(within(step).getByText('1 of 4')).toBeInTheDocument()
    // The first setup opened, its features under it.
    expect(setupOpen()).toHaveTextContent('Folder 1')
    step = await next(step, 'Added by Toolpath', '2 of 4')
    step = await next(step, 'Not machined', '3 of 4')
    // The list shown, by reason, under the view as it was.
    expect(anchor('plan-not-machined')?.contains(panel())).toBe(true)
    expect(viewShown()).toBe('Rules')
    step = await next(step, 'Rules', '4 of 4')
    // The list closed for the part's rules under it.
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
    expect(anchor('plan-dfm')).toHaveTextContent('Rules')
    // Back to the list: shown again.
    fireEvent.click(within(step).getByRole('button', { name: 'Back' }))
    step = await screen.findByRole('dialog', { name: 'Not machined' })
    expect(panel()).toBeInTheDocument()
    fireEvent.click(within(step).getByRole('button', { name: 'Next' }))
    step = await screen.findByRole('dialog', { name: 'Rules' })
    fireEvent.click(within(step).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // As it was: no setup open, the list closed, the view chosen. A tour moves nothing.
    expect(setupOpen()).toBeNull()
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
    expect(viewShown()).toBe('Rules')
    expect(stub.move).not.toHaveBeenCalled()
  })

  it('closes the Not machined list it opened when skipped there, and leaves one open that was', async () => {
    await openPage({ stage: 'review' })
    let step = await startTour('Setups')
    step = await next(step, 'Not machined', '2 of 3')
    expect(panel()).toBeInTheDocument()
    fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
    // Open before the tour: open after it, though a step closed it.
    fireEvent.click(listButton())
    expect(panel()).toBeInTheDocument()
    step = await startTour('Setups')
    step = await next(step, 'Not machined', '2 of 3')
    step = await next(step, 'Rules', '3 of 3')
    expect(screen.queryByRole('region', { name: /^Not machined ·/ })).toBeNull()
    fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(panel()).toBeInTheDocument()
  })

  it('puts Review Plan’s Ignore back open after a step opened a setup in its place (D-65)', async () => {
    // The view as the page opens it, Selected, where Ignore open is lit (D-65, D-75).
    await openPage({
      stage: 'review',
      draft: { ...draftOf(), done: [2, 5], doneKernel: 'k1' },
      count: 2,
      paintDefaults: true,
    })
    const row = () => within(resultsTree()!).getByRole('button', { name: 'Ignore, 2' })
    fireEvent.click(row())
    expect(row()).toHaveAttribute('aria-pressed', 'true')
    expect(viewShown()).toBe('Selected')
    // The first step opens a setup, which closes Ignore as its row would.
    const step = await startTour('Setups')
    expect(row()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(within(step).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(row()).toHaveAttribute('aria-pressed', 'true')
    expect(viewShown()).toBe('Selected')
    expect(orangeRegions()).toEqual([2, 5])
  })

  it('offers no Plan Part tour on a closed revision, where nothing is edited', async () => {
    await openPage({ locked: true })
    expect(await tourItem()).toHaveAttribute('aria-disabled', 'true')
  })

  it('leaves ⌘Z and Delete to the page while a step is open; Escape closes only the tour', async () => {
    await openPage()
    await pinPocket()
    // Confirm closed the card: opened again, for Escape to leave it open.
    openFolder()
    const step = await startTour('Add setup')
    const focused = () => document.activeElement!
    // ⌘Z and ⌘⇧Z, pressed in the step, are the page's.
    fireEvent.keyDown(focused(), { key: 'z', code: 'KeyZ', metaKey: true })
    expectNothingHeld()
    fireEvent.keyDown(focused(), { key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true })
    expect(discardButton()).not.toBeDisabled()
    expect(step.isConnected).toBe(true)
    // Escape is the tour's alone: it ends, and the page backs out of nothing.
    const folder = screen.getByRole<HTMLInputElement>('radio', { name: 'Make Folder 1 active' })
    expect(folder.checked).toBe(true)
    const selection = viewer().selection
    fireEvent.keyDown(focused(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(folder.checked).toBe(true)
    expect(viewer().selection).toEqual(selection)
    expect(discardButton()).not.toBeDisabled()
    // The same Escape with no tour open is the page's: it backs out of the folder.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(folder.checked).toBe(false)
    // Delete, with a step open again, asks before removing the folder at hand.
    await startTour('Add setup')
    fireEvent.click(screen.getByRole('radio', { name: 'Make Folder 1 active' }))
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Remove Folder 1?')
  })
})

/*
  A part with holes: h1 and h2 identical, h3 the same bore deeper — two groups of identical holes,
  each hole two faces.
*/
const HOLE_MODEL = {
  ...MODEL,
  regions: [
    ...MODEL.regions,
    ...[7, 8, 9, 10, 11, 12].map((idx) => ({ idx, area: 4, shapeKind: 'Cylinder' })),
  ],
  features: [
    ...MODEL.features,
    { tag: 'h1', featureType: 'blind_hole', regionIdxs: [7, 8], machiningDirection: up },
    { tag: 'h2', featureType: 'blind_hole', regionIdxs: [9, 10], machiningDirection: up },
    { tag: 'h3', featureType: 'blind_hole', regionIdxs: [11, 12], machiningDirection: up },
  ],
}
const HOLE_SHEETS = {
  h1: { kind: 'Hole', diameter: 5, zMin: 0, zMax: 8, tipAngle: 118 },
  h2: { kind: 'Hole', diameter: 5, zMin: 0, zMax: 8, tipAngle: 118 },
  h3: { kind: 'Hole', diameter: 5, zMin: 0, zMax: 12, tipAngle: 118 },
} as FeatureSheets
const EIGHTS = '2× Blind hole Ø5 mm ↧8 mm'
const TWELVE = 'Blind hole Ø5 mm ↧12 mm'

describe('hole groups', () => {
  beforeEach(() => {
    stub.model = HOLE_MODEL
    stub.sheets = HOLE_SHEETS
  })

  it('lists a folder’s identical holes as one row, named for the group', async () => {
    await openPage({ mountAt: 'setup', draft: draftOf(['h1', 'h2', 'h3']) })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    await waitFor(() =>
      expect(within(planTree()).getByRole('button', { name: EIGHTS })).toBeInTheDocument(),
    )
    expect(within(planTree()).getByRole('button', { name: TWELVE })).toBeInTheDocument()
    expect(
      within(planTree()).queryByRole('button', { name: /^Blind hole Ø5 mm ↧8 mm$/ }),
    ).toBeNull()
  })

  it('lists the holes left to Toolpath as rows named for their groups, before loose faces', async () => {
    await openPage({ mountAt: 'setup' })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Toolpath Decides' }))
    await waitFor(() =>
      expect(within(planTree()).getByRole('button', { name: EIGHTS })).toBeInTheDocument(),
    )
    const tray = screen.getByRole('button', { name: EIGHTS }).closest('ul')!
    expect(
      within(tray)
        .getAllByRole('listitem')
        .map((each) => each.textContent)
        .slice(0, 2),
    ).toEqual([EIGHTS, TWELVE])
    // A hole's faces are its row's, not loose faces' rows.
    expect(within(tray).queryByText('Region 7')).toBeNull()
    // Its row selects the group.
    fireEvent.click(within(tray).getByRole('button', { name: EIGHTS }))
    await waitFor(() => expect(orangeRegions()).toEqual([7, 8, 9, 10]))
  })

  it('lists identical holes a Review Plan setup cuts alike as one row', async () => {
    const drilled = planOf([
      {
        ...PLAN.setups[0]!,
        actions: [
          ...PLAN.setups[0]!.actions,
          { idx: 1, toolName: 'Drill', featureTags: ['h1', 'h2', 'h3'] },
        ],
      },
    ])
    await openPage({ plan: drilled, draft: draftOf(['h1', 'h2', 'h3']) })
    atStage('review')
    fireEvent.click(within(resultsTree()!).getByRole('button', { name: 'Expand Folder 1' }))
    await waitFor(() =>
      expect(within(resultsTree()!).getByRole('button', { name: EIGHTS })).toBeInTheDocument(),
    )
    expect(within(resultsTree()!).getByRole('button', { name: TWELVE })).toBeInTheDocument()
  })

  it('takes every hole of a group out when its row is picked and Delete pressed', async () => {
    await openPage({ mountAt: 'setup', draft: draftOf(['h1', 'h2', 'h3']) })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    const group = await within(planTree()).findByRole('button', { name: EIGHTS })
    fireEvent.click(group, { metaKey: true })
    fireEvent.keyDown(window, { key: 'Delete' })
    await waitFor(() =>
      expect(within(planTree()).queryByRole('button', { name: EIGHTS })).toBeNull(),
    )
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['h3'])
  })

  it('takes every hole of a group out when its row is selected and Delete pressed', async () => {
    await openPage({ mountAt: 'setup', draft: draftOf(['h1', 'h2', 'h3']) })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    fireEvent.click(await within(planTree()).findByRole('button', { name: EIGHTS }))
    fireEvent.keyDown(window, { key: 'Delete' })
    await waitFor(() =>
      expect(within(planTree()).queryByRole('button', { name: EIGHTS })).toBeNull(),
    )
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['h3'])
  })

  it('selects a hole’s whole group from a click on the part, named for the group', async () => {
    await openPage({ mountAt: 'setup' })
    await waitFor(() => expect(viewer().onHoverFeature).toBeDefined())
    // Hover lights what a click would select: the group.
    act(() => viewer().onHoverFeature?.(pick(9)))
    expect(hoverLit()).toEqual([7, 8, 9, 10])
    act(() => viewer().onHoverFeature?.(null))
    await clickPart(pick(9))
    expect(orangeRegions()).toEqual([7, 8, 9, 10])
    expect(featureHeading(/^2× Blind hole Ø5 mm ↧8 mm$/)).toBeInTheDocument()
    // A lone hole is itself.
    await clickPart(pick(11))
    expect(orangeRegions()).toEqual([11, 12])
    expect(featureHeading(/^Blind hole Ø5 mm ↧12 mm$/)).toBeInTheDocument()
  })

  it('selects a folder row’s whole group', async () => {
    await openPage({ mountAt: 'setup', draft: draftOf(['h1', 'h2', 'h3']) })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
    fireEvent.click(await within(planTree()).findByRole('button', { name: EIGHTS }))
    await waitFor(() => expect(orangeRegions()).toEqual([7, 8, 9, 10]))
    expect(within(planTree()).getByRole('button', { name: EIGHTS })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('pins a hole’s group whole from its box, and leaves it whole to Toolpath, one step each', async () => {
    await openPage({ mountAt: 'setup' })
    await clickPart(pick(7))
    const feature = () => within(featureSection())
    fireEvent.click(feature().getByRole('button', { name: /^Pin to/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Pin to Folder 1/ }))
    expect(feature().getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
    fireEvent.click(undoButton())
    expect(feature().getByText('Toolpath Decides')).toBeInTheDocument()
    fireEvent.click(redoButton())
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['h1', 'h2'])
    await clickPart(pick(9))
    fireEvent.click(within(featureSection()).getByRole('button', { name: 'Leave to Toolpath' }))
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
  })

  it('stages a hole’s whole group in Adopt from one click', async () => {
    await openPage({ mountAt: 'setup' })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
    await clickPart(pick(8))
    // Listed as one row, named for the group (D-19).
    const staged = screen.getByRole('list', { name: 'Features to adopt or remove' })
    expect(
      within(staged)
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual([`Add: ${EIGHTS}`])
    fireEvent.click(footerButton('Confirm'))
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['h1', 'h2'])
  })

  it('takes a fresh group whole in Create/Edit, and Create pins its holes as Toolpath reads them, one step', async () => {
    await openPage({ mountAt: 'setup' })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create/Edit' }))
    await clickPart(pick(7))
    expect(orangeRegions()).toEqual([7, 8, 9, 10])
    fireEvent.click(footerButton('Create feature'))
    // Create closes the card; opened again, the folder lists them: one row, the group's.
    expect(folderCard()).toBeNull()
    openFolder()
    expect(within(planTree()).getByRole('button', { name: EIGHTS })).toBeInTheDocument()
    // One Undo takes the whole Create back.
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('button', { name: EIGHTS })).toBeNull()
    expect(within(planTree()).queryByRole('button', { name: /Blind hole/ })).toBeNull()
    fireEvent.click(redoButton())
    await applyPlan()
    // Each hole pinned as itself: no custom feature of their faces.
    expect(foldersOf(stub.server)[0]?.features).toEqual(['h1', 'h2'])
    expect(foldersOf(stub.server)[0]?.custom ?? []).toEqual([])
  })

  it('offers no group pencil on a part with no preparationId, as a feature has none (D-39)', async () => {
    stub.model = { ...HOLE_MODEL, preparationId: undefined } as unknown as typeof MODEL
    await openPage({ mountAt: 'setup', draft: draftOf(['h1', 'h2', 'h3']) })
    await clickPart(pick(7))
    expect(within(featureSection()).getByText('2 holes')).toBeInTheDocument()
    expect(within(featureSection()).queryByRole('button', { name: 'Edit group' })).toBeNull()
    expect(within(planTree()).queryByRole('button', { name: /^Edit 2× / })).toBeNull()
  })

  describe('taking holes out of a group', () => {
    const pinned = () => openPage({ mountAt: 'setup', draft: draftOf(['h1', 'h2', 'h3']) })
    const editGroup = async () => {
      await clickPart(pick(7))
      expect(within(featureSection()).getByText('2 holes')).toBeInTheDocument()
      fireEvent.click(within(featureSection()).getByRole('button', { name: 'Edit group' }))
      // Edited in the folder it is pinned in, its card open, as a feature's pencil does.
      expect(screen.queryByRole('region', { name: 'Editing hole group' })).toBeNull()
      const box = within(screen.getByRole('region', { name: 'Folder 1 details' }))
      expect(box.getByText('Editing 2× Blind hole Ø5 mm ↧8 mm')).toBeInTheDocument()
      return box
    }

    it('stages holes out from the part, and takes them out to Toolpath, remembered, in one step', async () => {
      await pinned()
      const box = await editGroup()
      expect(box.getByText('No holes taken out yet.')).toBeInTheDocument()
      expect(footerButton('Take holes out')).toBeDisabled()
      await clickPart(pick(10))
      expect(box.getByText('1 hole to take out')).toBeInTheDocument()
      expect(box.getByRole('button', { name: 'Hole 2' })).toHaveAttribute('aria-pressed', 'true')
      // The hole staged out goes bare, not in the folder's colour; the rest of the group stays selected.
      expect(orangeRegions()).toEqual([7, 8])
      expect(paintOf(9)).toBeUndefined()
      expect(paintOf(10)).toBeUndefined()
      // A click off the group does nothing.
      await clickPart(pick(11))
      expect(box.getByText('1 hole to take out')).toBeInTheDocument()
      fireEvent.click(footerButton('Take 1 hole out'))
      // Done, the edit goes and the folder's card closes with it, as every card's Confirm does:
      // nothing selected (D-87). Folder 1 opened, its row lists the hole left.
      expect(screen.queryByText(/^Editing 2× Blind hole/)).toBeNull()
      expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
      expect(featurePrompt()).toBeInTheDocument()
      openFolder()
      // Left to Toolpath, a row of its own there, its split mark saying where from.
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Toolpath Decides' }))
      const tray = within(planTree()).getAllByRole('button', { name: 'Blind hole Ø5 mm ↧8 mm' })
      expect(tray.length).toBe(2)
      expect(within(planTree()).getByLabelText('Taken out of its group')).toBeInTheDocument()
      fireEvent.click(undoButton())
      expect(within(planTree()).queryByLabelText('Taken out of its group')).toBeNull()
      fireEvent.click(redoButton())
      await applyPlan()
      expect(foldersOf(stub.server)[0]?.features).toEqual(['h1', 'h3'])
      expect(stub.server?.holeSplits).toEqual([
        { regions: [9, 10], preparationId: 'prep-1', from: 'f1' },
      ])
    })

    it('edits a group from its row’s pencil in the folder it is pinned in, that folder opening', async () => {
      await pinned()
      expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
      fireEvent.click(await within(planTree()).findByRole('button', { name: `Edit ${EIGHTS}` }))
      const box = within(screen.getByRole('region', { name: 'Folder 1 details' }))
      expect(box.getByText(`Editing ${EIGHTS}`)).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Editing hole group' })).toBeNull()
      // Its holes lit from the edit, no feature selected under it; a click on one stages it out.
      expect(orangeRegions()).toEqual([7, 8, 9, 10])
      await clickPart(pick(10))
      expect(box.getByText('1 hole to take out')).toBeInTheDocument()
      expect(orangeRegions()).toEqual([7, 8])
      fireEvent.click(footerButton('Take 1 hole out'))
      await applyPlan()
      expect(foldersOf(stub.server)[0]?.features).toEqual(['h1', 'h3'])
    })

    it('edits a group pinned nowhere in a box of its own, whatever folder is open', async () => {
      await openPage({ mountAt: 'setup' })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Toolpath Decides' }))
      fireEvent.click(await within(planTree()).findByRole('button', { name: EIGHTS }))
      fireEvent.click(within(featureSection()).getByRole('button', { name: 'Edit group' }))
      const box = within(screen.getByRole('region', { name: 'Editing hole group' }))
      expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
      await clickPart(pick(10))
      expect(box.getByText('1 hole to take out')).toBeInTheDocument()
      expect(orangeRegions()).toEqual([7, 8])
      // Take 1 hole out closes what is open under the box too, as in a folder's card.
      fireEvent.click(footerButton('Take 1 hole out'))
      expect(screen.queryByRole('region', { name: 'Editing hole group' })).toBeNull()
      expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
      expect(within(planTree()).getAllByLabelText('Taken out of its group')).toHaveLength(1)
    })

    it('edits a group in a box of its own when its folder has no tools yet', async () => {
      const unread = {
        ...draftOf(['h1', 'h2', 'h3']),
        ...planOfFolders([
          {
            id: 'f1',
            name: 'Folder 1',
            direction: { x: 0, y: 0, z: -1 },
            features: ['h1', 'h2', 'h3'],
            groups: [],
          },
        ]),
      }
      await openPage({ mountAt: 'setup', draft: unread })
      await clickPart(pick(7))
      fireEvent.click(within(featureSection()).getByRole('button', { name: 'Edit group' }))
      const box = within(screen.getByRole('region', { name: 'Editing hole group' }))
      await clickPart(pick(10))
      expect(box.getByText('1 hole to take out')).toBeInTheDocument()
    })

    it('edits a group in a box of its own when its folder has no tools yet, from another folder open', async () => {
      const unread = {
        ...draftOf(),
        ...planOfFolders([
          {
            id: 'f1',
            name: 'Folder 1',
            direction: { x: 0, y: 0, z: -1 },
            features: ['h1', 'h2', 'h3'],
            groups: [],
          },
          { id: 'f2', name: 'Folder 2', direction: up, features: [], groups: [] },
        ]),
      }
      await openPage({ mountAt: 'setup', draft: unread })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
      fireEvent.click(await within(planTree()).findByRole('button', { name: `Edit ${EIGHTS}` }))
      // Kept, not dropped as Folder 1's Analyzing card would have it: a box of its own.
      const box = within(screen.getByRole('region', { name: 'Editing hole group' }))
      await clickPart(pick(10))
      expect(box.getByText('1 hole to take out')).toBeInTheDocument()
    })

    it('keeps a group edited in a box of its own as its folder, open, is analyzed', async () => {
      const down = { x: 0, y: 0, z: -1 }
      stub.model = { ...HOLE_MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
      const unread = {
        ...draftOf(),
        ...planOfFolders([
          { id: 'f1', name: 'Folder 1', direction: down, features: ['h1', 'h2', 'h3'], groups: [] },
        ]),
      }
      await openPage({ mountAt: 'setup', draft: unread })
      showPart({ ...shown.part, directionsPending: true, directionsAsked: [down] })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
      expect(
        within(screen.getByRole('region', { name: 'Folder 1 details' })).getByText('Analyzing −Z…'),
      ).toBeInTheDocument()
      fireEvent.click(await within(planTree()).findByRole('button', { name: `Edit ${EIGHTS}` }))
      await clickPart(pick(10))
      const box = () => within(screen.getByRole('region', { name: 'Editing hole group' }))
      expect(box().getByText('1 hole to take out')).toBeInTheDocument()
      fireEvent.mouseEnter(box().getByRole('button', { name: 'Hole 1' }))
      expect(hoverLit()).toEqual([7, 8])
      // Analyzed, the folder's tools in: the edit stays, the hole staged out with it; what hover
      // lit in the place before goes.
      stub.model = { ...HOLE_MODEL, candidateDirections: [up, side, down] }
      showPart({
        ...shown.part,
        directionsPending: false,
        directionsAsked: [],
        directionsVersion: shown.part.directionsVersion + 1,
      })
      await waitFor(() => expect(screen.queryByText('Analyzing −Z…')).toBeNull())
      expect(box().getByText('1 hole to take out')).toBeInTheDocument()
      expect(hoverLit()).toEqual([])
      fireEvent.click(footerButton('Take 1 hole out'))
      await applyPlan()
      expect(foldersOf(stub.server)[0]?.features).toEqual(['h1', 'h3'])
    })

    it('edits a group from the feature box in the folder holding it, another folder open', async () => {
      // A hole is pinned in one setup at most: Folder 1 holds another hole, Folder 2 the group.
      const apart = {
        ...draftOf(['h3']),
        ...planOfFolders([
          ...foldersOf(draftOf(['h3'])),
          { id: 'f2', name: 'Folder 2', direction: up, features: ['h1', 'h2'], groups: [] },
        ]),
      }
      await openPage({ mountAt: 'setup', draft: apart })
      // Folder 1 open, the group picked from Folder 2's rows: Folder 2's card takes the edit.
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 2' }))
      fireEvent.click(await within(planTree()).findByRole('button', { name: EIGHTS }))
      fireEvent.click(within(featureSection()).getByRole('button', { name: 'Edit group' }))
      expect(
        within(screen.getByRole('region', { name: 'Folder 2 details' })).getByText(
          `Editing ${EIGHTS}`,
        ),
      ).toBeInTheDocument()
    })

    it('reads Create/Edit while a group is edited in its folder, and drops the edit on Discard, nothing taken out', async () => {
      await pinned()
      const box = await editGroup()
      expect(screen.getByRole('button', { name: 'Create/Edit' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      // Leaving waits, though nothing is taken out yet; Discard drops the edit.
      fireEvent.click(screen.getByRole('button', { name: 'Adopt' }))
      expect(await screen.findByText('Confirm or Discard first.')).toBeInTheDocument()
      expect(box.getByRole('button', { name: 'Take holes out' })).toBeDisabled()
      fireEvent.click(box.getByRole('button', { name: 'Discard' }))
      expect(screen.queryByText(/^Editing 2× Blind hole/)).toBeNull()
      expect(screen.getByRole('button', { name: 'Adopt' })).toHaveAttribute('aria-pressed', 'true')
      expectNothingHeld()
    })

    it('takes a hole out of every folder holding it, left to Toolpath', async () => {
      const twice = {
        ...draftOf(['h1', 'h2', 'h3']),
        ...planOfFolders([
          ...foldersOf(draftOf(['h1', 'h2', 'h3'])),
          { id: 'f2', name: 'Folder 2', direction: up, features: ['h2'], groups: [] },
        ]),
      }
      await openPage({ mountAt: 'setup', draft: twice })
      const box = await editGroup()
      await clickPart(pick(10))
      expect(box.getByText('1 hole to take out')).toBeInTheDocument()
      fireEvent.click(footerButton('Take 1 hole out'))
      await applyPlan()
      expect(foldersOf(stub.server).map((setup) => setup.features)).toEqual([['h1', 'h3'], []])
    })

    it('discards a staged group edit on Escape, and holds the page on it until then', async () => {
      await pinned()
      const box = await editGroup()
      fireEvent.click(box.getByRole('button', { name: 'Hole 1' }))
      expect(box.getByText('1 hole to take out')).toBeInTheDocument()
      // Leaving waits: Confirm or Discard first.
      fireEvent.click(within(planTree()).getByRole('button', { name: /^Ignore, / }))
      expect(await screen.findByText('Confirm or Discard first.')).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByText(/^Editing 2× Blind hole/)).toBeNull()
      expectNothingHeld()
    })

    it('adds a hole taken out back to its group, pinned where it was taken from, one step', async () => {
      await pinned()
      await editGroup()
      await clickPart(pick(10))
      fireEvent.click(footerButton('Take 1 hole out'))
      // The folder's card closed: a click on the part selects, adopting nothing.
      await clickPart(pick(9))
      const feature = within(featureSection())
      expect(
        feature.getByText('Taken out of 2× Blind hole Ø5 mm ↧8 mm in Folder 1'),
      ).toBeInTheDocument()
      fireEvent.click(feature.getByRole('button', { name: 'Add back to group' }))
      expect(featureHeading(/^2× Blind hole Ø5 mm ↧8 mm$/)).toBeInTheDocument()
      await applyPlan()
      expect(foldersOf(stub.server)[0]?.features).toEqual(['h1', 'h3', 'h2'])
      expect(stub.server?.holeSplits).toEqual([])
    })

    it('adds a hole read from both ends back as its folder reads it, whichever end is selected', async () => {
      stub.model = {
        ...HOLE_MODEL,
        // Its reading from −Z listed first: a click on it in Inspect reads that way.
        features: [
          {
            tag: 'h2under',
            featureType: 'blind_hole',
            regionIdxs: [9, 10],
            machiningDirection: { x: 0, y: 0, z: -1 },
          },
          ...HOLE_MODEL.features,
        ],
      }
      stub.sheets = { ...HOLE_SHEETS, h2under: HOLE_SHEETS.h2 } as FeatureSheets
      await pinned()
      await editGroup()
      await clickPart(pick(10))
      fireEvent.click(footerButton('Take 1 hole out'))
      // Its reading from −Z selected, which Folder 1 (+Z) would refuse to pin.
      await clickPart(pick(9))
      expect(within(featureSection()).getByText('−Z, +Z')).toBeInTheDocument()
      fireEvent.click(within(featureSection()).getByRole('button', { name: 'Add back to group' }))
      // Pinned as Folder 1 reads it, the split dropped: nothing refused.
      expect(within(featureSection()).queryByText(/Taken out of/)).toBeNull()
      await applyPlan()
      expect(foldersOf(stub.server)[0]?.features).toEqual(['h1', 'h3', 'h2'])
      expect(stub.server?.holeSplits).toEqual([])
    })
  })

  describe('threads', () => {
    const feature = () => within(featureSection())
    const pickThread = async (label: string) => {
      fireEvent.click(feature().getByRole('button', { name: /^Thread of / }))
      fireEvent.click((await screen.findAllByRole('option', { name: new RegExp(`^${label}`) }))[0]!)
    }

    it('gives a hole’s whole group a thread from its box, named for it, its steps said', async () => {
      await openPage({ mountAt: 'setup' })
      await clickPart(pick(7))
      fireEvent.click(feature().getByRole('button', { name: /^Thread of / }))
      // The closest to the hole by tap drill first, said so.
      const closest = await screen.findAllByRole('option', { name: /closest: tap drill$/ })
      expect(closest.map((each) => each.textContent)).toEqual([
        'M6×1closest: tap drill',
        '1/4-20 UNCclosest: tap drill',
        'M5.5×0.5closest: tap drill',
      ])
      fireEvent.click(closest[0]!)
      expect(featureHeading(/^2× M6×1 tapped hole ↧8 mm$/)).toBeInTheDocument()
      expect(feature().getByText('Drill ⌀5.026 mm · predrill')).toBeInTheDocument()
      expect(
        feature().getByText('Tap or thread mill M6×1 · 75 %, right-hand · Toolpath decides'),
      ).toBeInTheDocument()
      await applyPlan()
      expect(stub.server?.threads?.map((entry) => [entry.regions, entry.threading?.name])).toEqual([
        [[7, 8], 'ISO M6x1 6H Coarse'],
        [[9, 10], 'ISO M6x1 6H Coarse'],
      ])
    })

    it('forms less of the thread with a form tap, and drills for it', async () => {
      await openPage({ mountAt: 'setup' })
      await clickPart(pick(11))
      await pickThread('M6×1')
      fireEvent.click(feature().getByLabelText('Method'))
      fireEvent.click(await screen.findByRole('option', { name: 'Form tap' }))
      expect(feature().getByRole<HTMLInputElement>('spinbutton', { name: 'Thread %' }).value).toBe(
        '65',
      )
      expect(feature().getByText('Form tap M6×1 · 65 %, right-hand')).toBeInTheDocument()
      expect(feature().getByText('Drill ⌀5.558 mm · predrill')).toBeInTheDocument()
    })

    it('takes a % typed as one step, however many keys', async () => {
      await openPage({ mountAt: 'setup' })
      await clickPart(pick(11))
      await pickThread('M6×1')
      const percentage = feature().getByRole('spinbutton', { name: 'Thread %' })
      fireEvent.focus(percentage)
      fireEvent.change(percentage, { target: { value: '7' } })
      fireEvent.change(percentage, { target: { value: '70' } })
      fireEvent.blur(percentage)
      expect(feature().getByText(/· 70 %, right-hand/)).toBeInTheDocument()
      fireEvent.click(undoButton())
      expect(feature().getByText(/· 75 %, right-hand/)).toBeInTheDocument()
    })

    it('lets the % be cleared while typing, and puts it back when left empty', async () => {
      await openPage({ mountAt: 'setup' })
      await clickPart(pick(11))
      await pickThread('M6×1')
      const percentage = feature().getByRole<HTMLInputElement>('spinbutton', {
        name: 'Thread %',
      })
      fireEvent.focus(percentage)
      fireEvent.change(percentage, { target: { value: '' } })
      expect(percentage.value).toBe('')
      fireEvent.blur(percentage)
      expect(percentage.value).toBe('75')
      expect(feature().getByText(/· 75 %, right-hand/)).toBeInTheDocument()
    })

    it('takes a % typed to a whole %, so it is no group of its own', async () => {
      await openPage({ mountAt: 'setup' })
      await clickPart(pick(11))
      await pickThread('M6×1')
      const percentage = feature().getByRole<HTMLInputElement>('spinbutton', {
        name: 'Thread %',
      })
      fireEvent.focus(percentage)
      fireEvent.change(percentage, { target: { value: '66.6666667' } })
      fireEvent.blur(percentage)
      expect(percentage.value).toBe('67')
      expect(feature().getByText(/· 67 %, right-hand/)).toBeInTheDocument()
    })

    it('puts the % back on Escape, taking nothing typed', async () => {
      await openPage({ mountAt: 'setup' })
      await clickPart(pick(11))
      await pickThread('M6×1')
      const percentage = feature().getByRole<HTMLInputElement>('spinbutton', {
        name: 'Thread %',
      })
      fireEvent.focus(percentage)
      fireEvent.change(percentage, { target: { value: '90' } })
      fireEvent.keyDown(percentage, { key: 'Escape' })
      expect(percentage.value).toBe('75')
      fireEvent.blur(percentage)
      expect(feature().getByText(/· 75 %, right-hand/)).toBeInTheDocument()
    })

    it('holds a % typed below 50 to 50, taken on Enter', async () => {
      await openPage({ mountAt: 'setup' })
      await clickPart(pick(11))
      await pickThread('M6×1')
      const percentage = feature().getByRole<HTMLInputElement>('spinbutton', {
        name: 'Thread %',
      })
      fireEvent.focus(percentage)
      fireEvent.change(percentage, { target: { value: '7' } })
      expect(feature().getByText(/· 75 %, right-hand/)).toBeInTheDocument()
      fireEvent.keyDown(percentage, { key: 'Enter' })
      expect(percentage.value).toBe('50')
      expect(feature().getByText(/· 50 %, right-hand/)).toBeInTheDocument()
    })
  })

  describe('the Holes box', () => {
    const box = () => within(screen.getByRole('region', { name: 'Holes' }))
    const openHoles = async (tree: () => HTMLElement | null = planTree) => {
      fireEvent.click(await within(tree()!).findByRole('button', { name: /^Holes/ }))
      return box()
    }
    const paintIn = (color: number) =>
      (viewer().regionHighlights ?? [])
        .filter((each) => each.color === color)
        .map((each) => each.region)
        .sort((a, b) => a - b)

    it('lists a row per group of identical holes, every hole blue, a row lit orange on hover', async () => {
      // Under Selected, as the page opens: the box's blue (under Directions, each its direction's).
      await openPage({ mountAt: 'setup', paintDefaults: true })
      const holes = await openHoles()
      expect(holes.getByText('3 holes in 2 groups')).toBeInTheDocument()
      // The tray row counts holes, not its rows' groups.
      expect(within(planTree()).getByRole('button', { name: /^Holes, 3$/ })).toBeInTheDocument()
      expect(holes.getByRole('button', { name: EIGHTS })).toHaveTextContent('2×')
      expect(holes.getByRole('button', { name: TWELVE })).toHaveTextContent('1×')
      expect(paintIn(0x2563eb)).toEqual([7, 8, 9, 10, 11, 12])
      fireEvent.mouseEnter(holes.getByRole('button', { name: TWELVE }).closest('tr')!)
      expect(orangeRegions()).toEqual([11, 12])
      // No feature box: the Holes box is the right column's box.
      expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    })

    it('colours only the holes under Directions, each in its direction’s colour, the rest bare', async () => {
      await openPage({ mountAt: 'setup', draft: draftOf(['c0ffee']) })
      chooseView('Directions')
      await openHoles()
      const painted = viewer().regionHighlights ?? []
      expect(painted.map((each) => each.region).sort((a, b) => a - b)).toEqual([
        7, 8, 9, 10, 11, 12,
      ])
      // Every hole read from +Z here: one colour, the direction's, not the box's blue.
      expect(new Set(painted.map((each) => each.color)).size).toBe(1)
      expect(painted[0]!.color).not.toBe(0x2563eb)
      // Closed, the part is coloured by its folders again: the pinned pocket among them.
      fireEvent.click(screen.getByRole('button', { name: 'Close Holes' }))
      expect((viewer().regionHighlights ?? []).map((each) => each.region)).toContain(2)
    })

    it('opens a group’s row from a click on one of its holes, its thread settings with it', async () => {
      await openPage({ mountAt: 'setup' })
      const holes = await openHoles()
      await clickPart(pick(9))
      expect(holes.getByRole('button', { name: EIGHTS })).toHaveAttribute('aria-expanded', 'true')
      expect(orangeRegions()).toEqual([7, 8, 9, 10])
      expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    })

    it('gives a row’s holes a thread, the group named for it everywhere', async () => {
      await openPage({ mountAt: 'setup' })
      const holes = await openHoles()
      fireEvent.click(holes.getByRole('button', { name: `Thread of ${EIGHTS}` }))
      fireEvent.click((await screen.findAllByRole('option', { name: /^M6×1/ }))[0]!)
      expect(holes.getByRole('button', { name: '2× M6×1 tapped hole ↧8 mm' })).toBeInTheDocument()
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Holes' }))
      expect(
        within(planTree()).getByRole('button', { name: '2× M6×1 tapped hole ↧8 mm' }),
      ).toBeInTheDocument()
    })

    it('keeps a row open through its edits: a thread chosen, its method changed', async () => {
      await openPage({ mountAt: 'setup' })
      const holes = await openHoles()
      fireEvent.click(holes.getByRole('button', { name: TWELVE }))
      fireEvent.click(holes.getByRole('button', { name: `Thread of ${TWELVE}` }))
      fireEvent.click((await screen.findAllByRole('option', { name: /^M6×1/ }))[0]!)
      const row = () => holes.getByRole('button', { name: 'M6×1 tapped hole ↧12 mm' })
      expect(row()).toHaveAttribute('aria-expanded', 'true')
      fireEvent.click(holes.getByLabelText('Method'))
      fireEvent.click(await screen.findByRole('option', { name: 'Form tap' }))
      expect(row()).toHaveAttribute('aria-expanded', 'true')
      expect(holes.getByText('Form tap M6×1 · 65 %, right-hand')).toBeInTheDocument()
    })

    it('sorts by a column, again the other way', async () => {
      await openPage({ mountAt: 'setup' })
      const holes = await openHoles()
      const order = () =>
        holes
          .getAllByRole('button')
          .filter((each) => /^\d+×$/.test(each.textContent))
          .map((each) => each.getAttribute('aria-label'))
      fireEvent.click(holes.getByRole('button', { name: 'Depth mm' }))
      expect(order()).toEqual([EIGHTS, TWELVE])
      fireEvent.click(holes.getByRole('button', { name: 'Depth mm' }))
      expect(order()).toEqual([TWELVE, EIGHTS])
      expect(holes.getByRole('columnheader', { name: 'Depth mm' })).toHaveAttribute(
        'aria-sort',
        'descending',
      )
    })

    it('draws one group alone, and opens its feature box over the box, back to it', async () => {
      await openPage({ mountAt: 'setup' })
      const holes = await openHoles()
      fireEvent.click(holes.getByRole('button', { name: `Isolate ${TWELVE}` }))
      expect(viewer().isolateRegions).toEqual([11, 12])
      fireEvent.click(holes.getByRole('button', { name: `Isolate ${TWELVE}` }))
      expect(viewer().isolateRegions).toBeUndefined()
      fireEvent.click(holes.getByRole('button', { name: EIGHTS }))
      fireEvent.click(holes.getByRole('button', { name: 'All options and details →' }))
      expect(featureHeading(/^2× Blind hole Ø5 mm ↧8 mm$/)).toBeInTheDocument()
      fireEvent.click(within(featureSection()).getByRole('button', { name: '‹ Holes' }))
      expect(screen.getByRole('region', { name: 'Holes' })).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('region', { name: 'Holes' })).toBeNull()
    })

    it('keeps the box under a pinned group’s feature box, opened from it, folder and all', async () => {
      await openPage({ mountAt: 'setup', draft: draftOf(['h1', 'h2', 'h3']) })
      const holes = await openHoles()
      fireEvent.click(holes.getByRole('button', { name: EIGHTS }))
      fireEvent.click(holes.getByRole('button', { name: 'All options and details →' }))
      expect(featureHeading(/^2× Blind hole Ø5 mm ↧8 mm$/)).toBeInTheDocument()
      expect(within(featureSection()).getByText('Pinned to Folder 1 · from +Z')).toBeInTheDocument()
      fireEvent.click(within(featureSection()).getByRole('button', { name: '‹ Holes' }))
      expect(screen.getByRole('region', { name: 'Holes' })).toBeInTheDocument()
    })

    it('shows the box read only in Review Plan', async () => {
      const drilled = planOf([
        {
          ...PLAN.setups[0]!,
          actions: [
            ...PLAN.setups[0]!.actions,
            { idx: 1, toolName: 'Drill', featureTags: ['h1', 'h2', 'h3'] },
          ],
        },
      ])
      await openPage({ plan: drilled, draft: draftOf(['h1', 'h2', 'h3']) })
      atStage('review')
      const holes = await openHoles(resultsTree)
      expect(holes.getByText('Threads are set in Plan Part.')).toBeInTheDocument()
      expect(holes.getByRole('button', { name: `Thread of ${EIGHTS}` })).toBeDisabled()
      expect(holes.queryByRole('button', { name: 'All options and details →' })).toBeNull()
      // A row opened selects its group below, the box staying where it is.
      fireEvent.click(holes.getByRole('button', { name: EIGHTS }))
      expect(screen.getByRole('region', { name: 'Holes' })).toBeInTheDocument()
      expect(holes.getByRole('button', { name: EIGHTS })).toHaveAttribute('aria-expanded', 'true')
      expect(orangeRegions()).toEqual([7, 8, 9, 10])
    })

    it('closes the box on Escape in Review Plan, as in Plan Part', async () => {
      const drilled = planOf([
        {
          ...PLAN.setups[0]!,
          actions: [
            ...PLAN.setups[0]!.actions,
            { idx: 1, toolName: 'Drill', featureTags: ['h1', 'h2', 'h3'] },
          ],
        },
      ])
      await openPage({ plan: drilled, draft: draftOf(['h1', 'h2', 'h3']) })
      atStage('review')
      await openHoles(resultsTree)
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('region', { name: 'Holes' })).toBeNull()
    })
  })
})

describe('setups on machines and tool cribs', () => {
  /** Folder 1 facing up, then Folder 2 facing up too, each as `more` says. */
  const twoUp = (first: Partial<DraftSetup> = {}, second: Partial<DraftSetup> = {}): PlanDraft => {
    const [f1, f2] = planOfFolders([
      { id: 'f1', name: 'Folder 1', direction: up, features: [], groups: [] },
      { id: 'f2', name: 'Folder 2', direction: up, features: [], groups: [] },
    ]).setups
    return {
      ...draftOf(),
      setups: [
        { ...f1!, ...first },
        { ...f2!, ...second },
      ],
    }
  }
  const cardOf = (name: string) => within(screen.getByRole('region', { name: `${name} details` }))
  const open = (name: string) =>
    fireEvent.click(within(planTree()).getByRole('radio', { name: `Make ${name} active` }))

  beforeEach(() => {
    stub.machines = [machine('haas', 'Haas VF-2', ['3axis']), machine('dmu', 'DMU 50')]
    stub.libraries = [library('Default tools', ['N'], true), library('Steel tools', ['P'])]
  })

  it('starts a setup added after the open one with its machine, crib, workholding and process', async () => {
    const crib = [{ kind: 'implicit' as const, id: 'Steel tools' }]
    await openPage({
      draft: {
        ...draftOf(),
        setups: [
          {
            ...draftOf().setups[0]!,
            machineProfileId: 'dmu',
            toolCrib: crib,
            workholding: 'vacuumTable',
          },
        ],
      },
    })
    open('Folder 1')
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, side))
    expect(cardOf('Setup 1').getByRole('button', { name: 'Machine' })).toHaveTextContent('DMU 50')
    await applyPlan()
    expect(stub.server?.setups[1]).toMatchObject({
      name: 'Setup 1',
      machineProfileId: 'dmu',
      toolCrib: crib,
      workholding: 'vacuumTable',
      process: '3axis',
      direction: side,
    })
  })

  it('saves each setup on its own machine, and its crib as edited on its card', async () => {
    const crib = [
      { kind: 'implicit' as const, id: 'Default tools' },
      { kind: 'implicit' as const, id: 'Steel tools' },
    ]
    await openPage({
      draft: twoUp({ machineProfileId: 'haas', toolCrib: crib }, { workholding: 'vacuumTable' }),
    })
    open('Folder 2')
    fireEvent.click(cardOf('Folder 2').getByRole('button', { name: 'Machine' }))
    fireEvent.click(await screen.findByRole('option', { name: 'DMU 50' }))
    // Each row leads with its machine.
    const rowOf = (name: string) =>
      within(
        within(planTree())
          .getByRole('radio', { name: `Make ${name} active` })
          .closest('[data-folder-row]') as HTMLElement,
      )
    expect(rowOf('Folder 1').getByText('Haas VF-2 · Vise')).toBeInTheDocument()
    expect(rowOf('Folder 2').getByText('DMU 50 · Vacuum table')).toBeInTheDocument()
    open('Folder 1')
    fireEvent.click(cardOf('Folder 1').getByRole('button', { name: /^Remove Steel tools/ }))
    await applyPlan()
    expect(
      stub.server?.setups.map(({ id, machineProfileId, toolCrib }) => [
        id,
        machineProfileId,
        toolCrib,
      ]),
    ).toEqual([
      ['f1', 'haas', [{ kind: 'implicit', id: 'Default tools' }]],
      ['f2', 'dmu', []],
    ])
  })

  it('refuses a workholding that puts one direction twice in a group of setups', async () => {
    await openPage({ draft: twoUp({}, { workholding: 'vacuumTable' }) })
    open('Folder 2')
    fireEvent.click(cardOf('Folder 2').getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Vise' }))
    expect(
      await screen.findByText(
        'Folder 1 already holds the part that way, on the same machine, tool crib and workholding. Use it, or change one setup’s workholding.',
      ),
    ).toBeInTheDocument()
    expectNothingHeld()
  })

  it('leads a never-set-up part’s results with the machine Toolpath planned each on', async () => {
    const empty = { ...draftOf(), ...planOfFolders([]) }
    await openPage({
      stage: 'review',
      plan: planOf(PLAN_WITH_SIDE.setups.map((setup) => ({ ...setup, machineName: 'Haas VF-2' }))),
      count: 2,
      draft: { ...empty, inputs: { ...empty.inputs, machineProfileId: 'haas' } },
    })
    const rows = [...resultsTree()!.querySelectorAll<HTMLElement>('[data-setup-row]')]
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(within(row).getByText(/^Haas VF-2( · |$)/)).toBeInTheDocument()
    }
  })

  it('says a machine refused under its Machine until Undo', async () => {
    await openPage({ draft: twoUp({ process: '3+2' }, { workholding: 'vacuumTable' }) })
    open('Folder 2')
    fireEvent.click(cardOf('Folder 2').getByRole('button', { name: 'Machine' }))
    fireEvent.click(await screen.findByRole('option', { name: 'DMU 50' }))
    // The 3+2 setup's own row: its card holds its machine.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Folder 1' }))
    fireEvent.click(cardOf('Folder 1').getByRole('button', { name: /^Machine/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'Haas VF-2' }))
    const said = 'Haas VF-2 can’t run 3+2. Change this setup’s process type first.'
    expect(await cardOf('Folder 1').findByText(said)).toBeInTheDocument()
    fireEvent.click(undoButton())
    expect(cardOf('Folder 1').queryByText(said)).toBeNull()
  })

  it('offers a setup only the processes its machine runs', async () => {
    await openPage({ draft: twoUp({ machineProfileId: 'haas' }, { workholding: 'vacuumTable' }) })
    open('Folder 1')
    const card = cardOf('Folder 1')
    expect(card.getByRole('radio', { name: '3 axis' })).toHaveAttribute('aria-checked', 'true')
    expect(card.getByRole('radio', { name: '3+2' })).toBeDisabled()
    // Folder 2, on no machine, may take either, but on a vacuum table not 3+2, which it says.
    open('Folder 2')
    const tilt = cardOf('Folder 2').getByRole('radio', { name: '3+2' })
    expect(tilt).toBeDisabled()
    expect(document.getElementById(tilt.getAttribute('aria-describedby')!)).toHaveTextContent(
      'A vacuum table doesn’t tilt',
    )
    fireEvent.click(cardOf('Folder 2').getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Vise' }))
    await waitFor(() =>
      expect(cardOf('Folder 2').getByRole('radio', { name: '3+2' })).not.toBeDisabled(),
    )
  })

  it('takes Pick a face pressed again as stopping, with no setups yet', async () => {
    await openPage({ mountAt: 'setup', draft: { ...draftOf(), ...planOfFolders([]) } })
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const picking = screen.getByRole('button', { name: 'Pick a face' })
    expect(picking).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(picking)
    expect(screen.getByRole('button', { name: 'Add setup' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.queryByRole('region', { name: 'Setup 1 details' })).toBeNull()
  })

  it('takes Pick a face pressed again as stopping, the setup open as it started undone', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    await clickPart(facePick(3, side))
    // Setup 1 open, Add setup goes after it; Undo then takes it away.
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    const picking = screen.getByRole('button', { name: 'Pick a face' })
    expect(picking).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(picking)
    expect(screen.getByRole('button', { name: 'Add setup' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('holds a new setup’s machine, crib, vise grip and process type on its card, and adds it with them in one Undo step (D-90)', async () => {
    const crib = [
      { kind: 'implicit' as const, id: 'Default tools' },
      { kind: 'implicit' as const, id: 'Steel tools' },
    ]
    await openPage({
      draft: {
        ...draftOf(),
        setups: [{ ...draftOf().setups[0]!, machineProfileId: 'haas', toolCrib: crib }],
      },
    })
    open('Folder 1')
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const added = () => cardOf('Setup 1')
    expect(added().getByRole('button', { name: /^Machine/ })).toHaveTextContent('Haas VF-2')
    fireEvent.click(added().getByRole('button', { name: /^Machine/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'DMU 50' }))
    fireEvent.click(added().getByRole('button', { name: /^Remove Steel tools/ }))
    const grip = () => added().getByRole('spinbutton', { name: /Min grip/ })
    fireEvent.change(grip(), { target: { value: '4' } })
    fireEvent.blur(grip())
    fireEvent.click(added().getByRole('radio', { name: '3+2' }))
    // Held on the card as it will be made; nothing added yet.
    expect(added().getByRole('button', { name: /^Machine/ })).toHaveTextContent('DMU 50')
    expect(added().queryByRole('button', { name: /^Remove Steel tools/ })).toBeNull()
    expect((grip() as HTMLInputElement).value).toBe('4')
    expect(added().getByRole('radio', { name: '3+2' })).toHaveAttribute('aria-checked', 'true')
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(undoButton()).toBeDisabled()
    await clickPart(facePick(3, side))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    // One step takes it all back, and one brings it all again.
    fireEvent.click(undoButton())
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(undoButton()).toBeDisabled()
    fireEvent.click(redoButton())
    await applyPlan()
    expect(stub.server?.setups[1]).toMatchObject({
      machineProfileId: 'dmu',
      toolCrib: [crib[0]],
      viseGrip: expect.objectContaining({ min: 4 }),
      process: '3+2',
      direction: side,
    })
  })

  it('reads the settings held on a new setup’s card again as Undo and Redo change the setup it starts from, leaving out one refused', async () => {
    stub.machines = [...stub.machines, machine('five', 'DMU 5X', ['3+2'], 45)]
    await openPage({
      draft: {
        ...draftOf(),
        setups: [{ ...draftOf().setups[0]!, machineProfileId: 'dmu', process: '3+2' }],
      },
    })
    open('Folder 1')
    // Folder 1 moved to a machine that runs 3+2 alone, then that undone: Redo has it.
    fireEvent.click(cardOf('Folder 1').getByRole('button', { name: /^Machine/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'DMU 5X' }))
    await waitFor(() => expect(undoButton()).not.toBeDisabled())
    fireEvent.click(undoButton())
    // A setup added after it starts on DMU 50, as Folder 1 is now: a vacuum table is held, which
    // makes it 3 axis.
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const added = () => cardOf('Setup 1')
    fireEvent.click(added().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Vacuum table' }))
    expect(added().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vacuum table')
    expect(added().getByRole('radio', { name: '3 axis' })).toHaveAttribute('aria-checked', 'true')
    // Redo puts Folder 1, and the setup it starts, on DMU 5X, which runs no 3 axis: the vacuum
    // table is read as the setup stands now, not as it stood when held, and left out.
    fireEvent.click(redoButton())
    expect(added().getByRole('button', { name: /^Machine/ })).toHaveTextContent('DMU 5X')
    expect(added().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vise')
    expect(added().getByRole('radio', { name: '3+2' })).toHaveAttribute('aria-checked', 'true')
    // Undo again: DMU 50, and the vacuum table it was held with.
    fireEvent.click(undoButton())
    expect(added().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vacuum table')
    fireEvent.click(redoButton())
    await clickPart(facePick(3, side))
    await applyPlan()
    expect(stub.server?.setups[1]).toMatchObject({
      machineProfileId: 'five',
      process: '3+2',
      workholding: 'syntheticVise',
      direction: side,
    })
  })

  it('refuses a vacuum table on a new setup’s card whose machine runs no 3 axis, holding nothing (D-90)', async () => {
    stub.machines = [...stub.machines, machine('five', 'DMU 5X', ['3+2'], 45)]
    await openPage({
      draft: {
        ...draftOf(),
        setups: [{ ...draftOf().setups[0]!, machineProfileId: 'five', process: '3+2' }],
      },
    })
    open('Folder 1')
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const added = () => cardOf('Setup 1')
    fireEvent.click(added().getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Vacuum table' }))
    expect(
      await screen.findByText(
        'That machine can’t run 3 axis. Change this setup’s process type first.',
      ),
    ).toBeInTheDocument()
    expect(added().getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vise')
    expect(added().getByRole('radio', { name: '3+2' })).toHaveAttribute('aria-checked', 'true')
  })

  it('says a machine refused on a new setup’s card under its Machine, naming it (D-90)', async () => {
    await openPage({
      draft: twoUp({ machineProfileId: 'dmu', process: '3+2' }, { workholding: 'vacuumTable' }),
    })
    open('Folder 1')
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const added = () => cardOf('Setup 1')
    fireEvent.click(added().getByRole('button', { name: /^Machine/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'Haas VF-2' }))
    const said = 'Haas VF-2 can’t run 3+2. Change this setup’s process type first.'
    expect(await added().findByText(said)).toBeInTheDocument()
    expect(added().getByRole('button', { name: /^Machine/ })).toHaveTextContent('DMU 50')
    // Closed and opened again, the card is a new one: nothing was refused on it.
    fireEvent.click(added().getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    expect(added().queryByText(said)).toBeNull()
    // Refused again, then a setting taken: the message goes.
    fireEvent.click(added().getByRole('button', { name: /^Machine/ }))
    fireEvent.click(await screen.findByRole('option', { name: 'Haas VF-2' }))
    expect(await added().findByText(said)).toBeInTheDocument()
    fireEvent.click(added().getByRole('radio', { name: '3 axis' }))
    expect(added().queryByText(said)).toBeNull()
  })

  /** The foot of the Plan Part tree: the row of Add setup, below the tree itself. */
  const treeFoot = () => screen.getByRole('button', { name: 'Add setup' }).closest('.border-t')!

  it('says whether Toolpath may add setups at the foot of the tree, not on the part’s card, saved with the plan', async () => {
    await openPage({ draft: twoUp({}, { workholding: 'vacuumTable' }) })
    showPartDetails()
    const details = within(partDetails()!)
    expect(details.getByText('Part · 2 setups')).toBeInTheDocument()
    expect(details.queryByRole('switch', { name: 'Toolpath may add setups' })).toBeNull()
    const toggle = within(treeFoot() as HTMLElement).getByRole('switch', {
      name: 'Toolpath may add setups',
    })
    // Left of the buttons, which keep the right.
    expect(
      toggle.compareDocumentPosition(screen.getByRole('button', { name: 'Add setup' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(toggle)
    await applyPlan()
    expect(stub.server?.mayAddSetups).toBe(false)
  })

  it('shows the switch disabled, with why, on a plan that can’t change', async () => {
    await openPage({ draft: twoUp({}, { workholding: 'vacuumTable' }), locked: true })
    expect(screen.getByRole('switch', { name: 'Toolpath may add setups' })).toBeDisabled()
  })

  it('offers no Toolpath may add setups switch with no setups, where it changes nothing', async () => {
    await openPage({ mountAt: 'setup', draft: { ...draftOf(), ...planOfFolders([]) } })
    showPartDetails()
    expect(within(partDetails()!).getByText('Part · 0 setups')).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Toolpath may add setups' })).toBeNull()
  })

  it('offers it in Plan Part alone, never in Review Plan', async () => {
    await openPage({ stage: 'review' })
    expect(screen.queryByRole('switch', { name: 'Toolpath may add setups' })).toBeNull()
  })

  it('shows the plan’s setups on the part’s card in Review Plan', async () => {
    await openPage({ stage: 'review' })
    expect(within(partDetails()!).getByText(/^Part · \d+ setups?$/)).toBeInTheDocument()
  })
})

describe('a 3+2 setup and its frames', () => {
  /** Folder 1, held +Z in a vise, 3+2 on the DMU tilting `tilt`, stating `features`. */
  const tilting = (tilt: number, features: DraftSetup['features'] = []): PlanDraft => {
    stub.machines = [machine('dmu', 'DMU 50', ['3axis', '3+2'], tilt)]
    const drawn = draftOf()
    return {
      ...drawn,
      setups: drawn.setups.map((setup) => ({
        ...setup,
        machineProfileId: 'dmu',
        process: '3+2' as const,
        features,
      })),
    }
  }
  const openFolder = () =>
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
  const card = (name: string) => within(screen.getByRole('region', { name: `${name} details` }))
  /** Add frames' list on the 3+2 setup's card. */
  const framesList = () => within(card('Folder 1').getByRole('group', { name: 'Add frames' }))
  /** Confirm on the 3+2 setup's card: the frames listed added. */
  const addListed = () =>
    fireEvent.click(card('Folder 1').getByRole('button', { name: /^Add \d+ frames?$/ }))

  it('shows Add frames as it opens: a click on a face lists a frame facing it, added on Confirm, its features added in it', async () => {
    await openPage({ draft: tilting(45) })
    openFolder()
    expect(card('Folder 1').getByText('Setup · no features')).toBeInTheDocument()
    // Add frames in place of Selection Mode: no Adopt, no Create/Edit.
    expect(card('Folder 1').getByText('Frames')).toBeInTheDocument()
    // No explainer under its heading.
    expect(card('Folder 1').queryByText(/^Click a face/)).toBeNull()
    expect(card('Folder 1').queryByRole('button', { name: 'Create/Edit' })).toBeNull()
    expect(card('Folder 1').queryByRole('group', { name: 'Adopt' })).toBeNull()
    expect(card('Folder 1').queryByRole('checkbox')).toBeNull()
    expect(framesList().getByText('No frames yet.')).toBeInTheDocument()
    expect(card('Folder 1').getByRole('button', { name: 'Confirm' })).toBeDisabled()
    // The pocket's floor faces +Z: Frame 1, +Z — listed, not yet in the plan.
    await clickPart(facePick(2, up))
    expect(await framesList().findByText('Frame 1')).toBeInTheDocument()
    expect(framesList().getByText(/Region 2/)).toBeInTheDocument()
    // One row a frame, no feature with it: Add features and ✕ on the row.
    const added = within(framesList().getByRole('list', { name: 'Frames to add' }))
    expect(added.getAllByRole('listitem')).toHaveLength(1)
    expect(added.getByRole('button', { name: 'Add features to Frame 1' })).toBeInTheDocument()
    expect(added.getByRole('button', { name: 'Take Frame 1 off the list' })).toBeInTheDocument()
    expect(within(planTree()).queryByRole('button', { name: 'Frame 1' })).toBeNull()
    // Drawn while it is listed as if added: a numbered line on the reach, beside the setup's
    // machine Z line — no arrow.
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: up, label: '1' }],
      alone: false,
    })
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toEqual([])
    // Its row clicked, its line stands out, no arrow; again, none does.
    fireEvent.click(added.getByRole('button', { name: 'Show Frame 1 on the part' }))
    expect(viewer().tiltReach?.open).toBe(0)
    expect(viewer().ownArrows).toEqual([])
    fireEvent.click(added.getByRole('button', { name: 'Show Frame 1 on the part' }))
    expect(viewer().tiltReach?.open).toBeNull()
    addListed()
    expect(await within(planTree()).findByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
    // Confirm closes the card; opened again, the frame is among those it has, the setup
    // still without features.
    expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
    openFolder()
    expect(
      within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' })).getByText(
        'Frame 1',
      ),
    ).toBeInTheDocument()
    expect(card('Folder 1').queryByRole('list', { name: 'Frames to add' })).toBeNull()
    expect(card('Folder 1').getByText('Setup · no features')).toBeInTheDocument()
  })

  it('goes back from a frame’s card to its setup’s, to add another frame', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]) })
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
    fireEvent.click(card('Frame 1').getByRole('button', { name: 'Folder 1' }))
    expect(await card('Folder 1').findByText('Frames')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull()
  })

  it('holds Back with a feature staged in the frame: Confirm or Discard first', async () => {
    await openPage({ draft: tilting(90) })
    openFolder()
    await clickPart(facePick(4, side))
    addListed()
    fireEvent.click(await within(planTree()).findByRole('radio', { name: 'Make Frame 1 active' }))
    await clickPart(facePick(4, side))
    fireEvent.click(card('Frame 1').getByRole('button', { name: 'Folder 1' }))
    expect(await card('Frame 1').findByText('Confirm or Discard first.')).toBeInTheDocument()
  })

  it('takes a frame off the list by a click on its face again, by its ✕, or all by Discard', async () => {
    await openPage({ draft: tilting(90) })
    openFolder()
    await clickPart(facePick(2, up))
    await framesList().findByText('Frame 1')
    // Its face clicked again: its feature, and so the frame, off the list.
    await clickPart(facePick(2, up))
    await waitFor(() => expect(framesList().queryByText('Frame 1')).toBeNull())
    await clickPart(facePick(2, up))
    await clickPart(facePick(4, side))
    expect(await framesList().findByText('Frame 2')).toBeInTheDocument()
    fireEvent.click(framesList().getByRole('button', { name: 'Take Frame 1 off the list' }))
    // The one left is named as it will be: the first frame now.
    expect(await framesList().findByText('Frame 1')).toBeInTheDocument()
    expect(framesList().queryByText('Frame 2')).toBeNull()
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Discard' }))
    expect(framesList().getByText('No frames yet.')).toBeInTheDocument()
    expect(within(planTree()).queryByRole('button', { name: 'Frame 1' })).toBeNull()
    expectNothingHeld()
  })

  it('holds leaving with frames listed: Confirm or Discard first', async () => {
    await openPage({ draft: tilting(45) })
    openFolder()
    await clickPart(facePick(2, up))
    await framesList().findByText('Frame 1')
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Close' }))
    expect(await card('Folder 1').findByText('Confirm or Discard first.')).toBeInTheDocument()
  })

  it('opens a listed frame by its Add features, the list added first', async () => {
    await openPage({ draft: tilting(90) })
    openFolder()
    await clickPart(facePick(2, up))
    await clickPart(facePick(4, side))
    await framesList().findByText('Frame 2')
    fireEvent.click(framesList().getByRole('button', { name: 'Add features to Frame 2' }))
    expect(await screen.findByRole('region', { name: 'Frame 2 details' })).toBeInTheDocument()
    expect(within(planTree()).getByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
    // Both in one undo step.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(within(planTree()).queryByRole('button', { name: 'Frame 1' })).toBeNull(),
    )
  })

  it('lists the frames it has, each to edit or remove, removed with its features on Confirm', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    const has = within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' }))
    expect(has.getByText('Frame 1')).toBeInTheDocument()
    expect(has.getByText('Frame 2')).toBeInTheDocument()
    fireEvent.click(has.getByRole('button', { name: 'Remove Frame 2' }))
    // Listed to go, kept until Confirm: Keep puts it back.
    expect(has.getByRole('button', { name: 'Keep Frame 2' })).toBeInTheDocument()
    expect(within(planTree()).getByRole('button', { name: 'Frame 2' })).toBeInTheDocument()
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Remove 1 frame' }))
    await waitFor(() =>
      expect(within(planTree()).queryByRole('button', { name: 'Frame 2' })).toBeNull(),
    )
    await applyPlan()
    expect(stub.server?.setups[0]?.features).toEqual([{ tag: 'c0ffee' }])
  })

  it('opens a frame it has by its Edit', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]) })
    openFolder()
    const has = within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' }))
    fireEvent.click(has.getByRole('button', { name: 'Edit Frame 1' }))
    expect(await screen.findByRole('region', { name: 'Frame 1 details' })).toBeInTheDocument()
  })

  it('asks, for a face a setup already faces, whether to move that setup in or add a frame', async () => {
    stub.machines = [machine('dmu', 'DMU 50', ['3axis', '3+2'], 90)]
    const drawn = draftOf()
    const [first] = drawn.setups
    const draft: PlanDraft = {
      ...drawn,
      setups: [
        { ...first!, machineProfileId: 'dmu', process: '3+2' as const, features: [] },
        {
          ...first!,
          id: 'side',
          name: 'Folder 2',
          machineProfileId: 'dmu',
          process: '3axis' as const,
          direction: side,
          features: [{ tag: 'slot' }],
        },
      ],
    }
    await openPage({ draft })
    openFolder()
    await clickPart(facePick(4, side))
    const ask = within(await card('Folder 1').findByRole('group', { name: 'Setup faces this way' }))
    expect(ask.getByText('Folder 2 already faces this way.')).toBeInTheDocument()
    fireEvent.click(ask.getByRole('button', { name: 'Move Folder 2 to frame' }))
    expect(await framesList().findByText(/1 feature from Folder 2/)).toBeInTheDocument()
    // Listed to move in, its way is taken: a face that way again lists nothing, asks nothing.
    await clickPart(facePick(4, side))
    expect(
      within(framesList().getByRole('list', { name: 'Frames to add' })).getAllByRole('listitem'),
    ).toHaveLength(1)
    expect(screen.queryByText('That is not a plan action.')).toBeNull()
    expect(card('Folder 1').queryByRole('group', { name: 'Setup faces this way' })).toBeNull()
    // Asked again, the other way: a new frame, empty.
    fireEvent.click(framesList().getByRole('button', { name: /^Take .* off the list$/ }))
    await clickPart(facePick(4, side))
    const again = within(
      await card('Folder 1').findByRole('group', { name: 'Setup faces this way' }),
    )
    fireEvent.click(again.getByRole('button', { name: 'New frame' }))
    expect(await framesList().findByText(/Region 4/)).toBeInTheDocument()
  })

  it('offers each 3 axis setup with features it can reach, moved in as a frame on Confirm', async () => {
    stub.machines = [machine('dmu', 'DMU 50', ['3axis', '3+2'], 90)]
    const drawn = draftOf()
    const [first] = drawn.setups
    const draft: PlanDraft = {
      ...drawn,
      setups: [
        { ...first!, machineProfileId: 'dmu', process: '3+2' as const, features: [] },
        {
          ...first!,
          id: 'side',
          name: 'Folder 2',
          machineProfileId: 'dmu',
          process: '3axis' as const,
          direction: side,
          features: [{ tag: 'slot' }],
        },
      ],
    }
    await openPage({ draft })
    openFolder()
    const takes = within(card('Folder 1').getByRole('list', { name: 'Move Setups to Frames' }))
    expect(takes.getByText('Folder 2')).toBeInTheDocument()
    // Clicked, its features show on the part in its colour; again, they go.
    expect(paintOf(4)).toBeUndefined()
    fireEvent.click(takes.getByRole('button', { name: 'Show Folder 2 on the part' }))
    expect(takes.getByRole('button', { name: 'Show Folder 2 on the part' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(paintOf(4)).toBeDefined()
    // Its line on the dome too, the way its features are cut from, numbered as the frame it would
    // become.
    expect(viewer().tiltReach?.frames).toMatchObject([{ direction: side, label: '1' }])
    fireEvent.click(takes.getByRole('button', { name: 'Show Folder 2 on the part' }))
    expect(paintOf(4)).toBeUndefined()
    expect(viewer().tiltReach?.frames).toEqual([])
    fireEvent.click(takes.getByRole('button', { name: 'Move Folder 2 to frame' }))
    expect(await framesList().findByText(/1 feature from Folder 2/)).toBeInTheDocument()
    // Its features come with it: Edit (a pencil), as for a frame it has, not Add features.
    expect(framesList().getByRole('button', { name: 'Edit Frame 1' })).toBeInTheDocument()
    expect(framesList().queryByRole('button', { name: 'Add features to Frame 1' })).toBeNull()
    expect(card('Folder 1').queryByRole('list', { name: 'Move Setups to Frames' })).toBeNull()
    addListed()
    await waitFor(() =>
      expect(within(planTree()).queryByRole('radio', { name: 'Make Folder 2 active' })).toBeNull(),
    )
    expect(within(planTree()).getByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
  })

  /** A 3+2 setup, Folder 1, and a 3 axis one with a feature it can take in as a frame. */
  const withJoinable = (): PlanDraft => {
    stub.machines = [machine('dmu', 'DMU 50', ['3axis', '3+2'], 90)]
    const drawn = draftOf()
    const [first] = drawn.setups
    return {
      ...drawn,
      setups: [
        { ...first!, machineProfileId: 'dmu', process: '3+2' as const, features: [] },
        {
          ...first!,
          id: 'side',
          name: 'Folder 2',
          machineProfileId: 'dmu',
          process: '3axis' as const,
          direction: side,
          features: [{ tag: 'slot' }],
        },
      ],
    }
  }

  it('draws its reach round its machine Z picked again, and a click in Frames shows what it was on', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage({ draft: withJoinable() })
    openFolder()
    const frames = () => card('Folder 1').getByRole('group', { name: 'Frames' })
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Pick on part' }))
    expect(frames().dataset['clickTarget']).toBe('idle')
    // Before a face is picked, as it is held; then round the way picked. Machine Z is its line on
    // the reach, never an arrow.
    expect(viewer().tiltReach).toMatchObject({ direction: up, frames: [], alone: false })
    expect(viewer().ownArrows).toEqual([])
    await clickPart(facePick(3, down))
    expect(viewer().tiltReach).toMatchObject({ direction: down, alone: false })
    expect(viewer().ownArrows).toEqual([])
    // A pick staged: Show and Move to frame in the idle Frames hold, doing nothing (D-34).
    const show = () => card('Folder 1').getByRole('button', { name: 'Show Folder 2 on the part' })
    fireEvent.click(show())
    expect(card('Folder 1').getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(show()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Move Folder 2 to frame' }))
    // Nothing picked: Show makes Frames live and shows Folder 2, in the one click; no frame was
    // listed meanwhile.
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Discard' }))
    expect(card('Folder 1').getByText('No frames yet.')).toBeInTheDocument()
    fireEvent.click(show())
    expect(frames().dataset['clickTarget']).toBe('live')
    expect(show()).toHaveAttribute('aria-pressed', 'true')
  })

  it('turns to its machine Z picked again on Set orientation, its card open on it, a click adding frames again', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage({ draft: withJoinable() })
    openFolder()
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, down))
    fireEvent.click(footerButton('Set orientation'))
    // The picking ends, the clicks back in Frames (D-91).
    const zAxis = card('Folder 1').getByRole('group', { name: 'Machine Z axis' })
    expect(zAxis.dataset['clickTarget']).toBe('idle')
    expect(within(zAxis).getByText('−Y')).toBeInTheDocument()
    expect(card('Folder 1').getByRole('group', { name: 'Frames' }).dataset['clickTarget']).toBe(
      'live',
    )
    expect(viewer().tiltReach).toMatchObject({ direction: down, picking: false })
    await clickPart(facePick(2, up))
    expect(await framesList().findByText(/Region 2/)).toBeInTheDocument()
    expect(within(zAxis).queryByText(/^Perpendicular/)).toBeNull()
  })

  it('draws its reach with the toolbar’s Arrows off while its machine Z is picked again, and only then', async () => {
    const drawnWithArrowsOff = () => shownReach({ reach: viewer().tiltReach, arrows: false })
    await openPage({ draft: withJoinable() })
    openFolder()
    expect(viewer().tiltReach).toMatchObject({ direction: up })
    expect(drawnWithArrowsOff()).toBeNull()
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Pick on part' }))
    expect(drawnWithArrowsOff()).toMatchObject({ direction: up })
    await clickPart(facePick(3, { x: 0.6, y: 0, z: 0.8 }))
    expect(drawnWithArrowsOff()).toMatchObject({ direction: { x: 0.6, y: 0, z: 0.8 } })
    fireEvent.click(footerButton('Set orientation'))
    expect(viewer().tiltReach).toMatchObject({ direction: { x: 0.6, y: 0, z: 0.8 } })
    expect(drawnWithArrowsOff()).toBeNull()
  })

  it('draws the frames its machine Z picked again leaves in the colours its card lists them in', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    // Folder 1 picked 14, with the pocket from +Z, the way it is held, and the slot from +X.
    stub.rowColors = [{ row: 'f1', color: 14 }]
    await openPage({
      part: { ...PART, rowColors: stub.rowColors },
      draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]),
    })
    openFolder()
    const drawn = () => viewer().tiltReach?.frames.map(({ color }) => `rgb(0, 0, ${color})`)
    const listed = () =>
      [
        ...card('Folder 1')
          .getByRole('list', { name: 'Frames in this setup' })
          .querySelectorAll<HTMLElement>('li span[aria-hidden]'),
      ].map((dot) => dot.style.backgroundColor)
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, down))
    // Machine Z in the setup's colour; +Z, a frame like any other now, no longer in it.
    expect(viewer().tiltReach).toMatchObject({ direction: down, color: 14 })
    expect(viewer().tiltReach?.frames.map(({ direction }) => direction)).toEqual([up, side])
    expect(viewer().tiltReach?.frames.map(({ color }) => color)).not.toContain(14)
    expect(drawn()).toEqual(listed())
    const picking = drawn()
    fireEvent.click(footerButton('Set orientation'))
    expect(drawn()).toEqual(picking)
  })

  it('draws no reach once turned to 3 axis as its machine Z is picked again, the way picked an arrow', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, discoveredDirections: [up, side, down] } as typeof MODEL
    await openPage({ draft: withJoinable() })
    openFolder()
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, down))
    expect(viewer().tiltReach).toMatchObject({ direction: down })
    // Its settings are not held: the change saves at once, the pick kept.
    fireEvent.click(card('Folder 1').getByRole('radio', { name: '3 axis' }))
    expect(viewer().tiltReach ?? null).toBeNull()
    expect(viewer().ownArrows).toMatchObject([{ direction: down }])
    expect(card('Folder 1').getByText('Perpendicular to Region 3')).toBeInTheDocument()
    expect(footerButton('Set orientation')).not.toBeDisabled()
  })

  it('drops its question about a face clicked as its machine Z is picked again', async () => {
    await openPage({ draft: withJoinable() })
    openFolder()
    const asked = () => card('Folder 1').queryByRole('group', { name: 'Setup faces this way' })
    await clickPart(facePick(4, side))
    expect(asked()).toBeInTheDocument()
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Pick on part' }))
    expect(asked()).toBeNull()
    await clickPart(facePick(3, { x: 0.6, y: 0, z: 0.8 }))
    fireEvent.click(footerButton('Set orientation'))
    // Nor is it asked again after.
    expect(asked()).toBeNull()
  })

  it('lists the setups it could take in as frames as its machine Z picked again would face', async () => {
    await openPage({ draft: withJoinable() })
    openFolder()
    const show = () => card('Folder 1').queryByRole('button', { name: 'Show Folder 2 on the part' })
    // Facing +Z, Folder 2 along +X is in its 90° reach, and offered.
    expect(show()).toBeInTheDocument()
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Pick on part' }))
    expect(show()).toBeInTheDocument()
    // Picked a way 143° off +X: Folder 2 is beyond its tilt from there, so no move is offered.
    await clickPart(facePick(3, { x: -0.6, y: 0, z: -0.8 }))
    expect(card('Folder 1').getByRole('group', { name: 'Frames' })).toBeInTheDocument()
    expect(show()).toBeNull()
    // Picked a way 53° off +X: in reach again.
    await clickPart(facePick(3, { x: 0.6, y: 0, z: 0.8 }))
    expect(show()).toBeInTheDocument()
  })

  it('lists its frames as its machine Z picked again would turn them', async () => {
    await openPage({
      draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'planned' }, { tag: 'slot', direction: side }]),
    })
    openFolder()
    const has = () => card('Folder 1').getByRole('list', { name: 'Frames in this setup' })
    // Facing +Z: its own way first, with the pocket and the face, then +X with the slot.
    expect(has()).toHaveTextContent('Frame 1 · 2 featuresFrame 2 · 1 feature')
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Pick on part' }))
    await clickPart(facePick(3, side))
    // Turned to +X: +X first, with the slot, and +Z after it, with the two.
    expect(has()).toHaveTextContent('Frame 1 · 1 featureFrame 2 · 2 features')
  })

  it('never adds a new 3+2 setup from a Show on its card, its pick held', async () => {
    await openPage({ draft: withJoinable() })
    openFolder()
    // Added after Folder 1, a 3+2 setup as it is: picked a way it waits on Add setup for (D-90).
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    await clickPart(facePick(3, tilted))
    fireEvent.click(aim().getByRole('button', { name: 'Show Folder 2 on the part' }))
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(aim().getByRole('group', { name: 'Frames' }).dataset['clickTarget']).toBe('idle')
    expect(aim().getByRole('button', { name: 'Add setup' })).not.toBeDisabled()
    expect(undoButton()).toBeDisabled()
  })

  it('draws a new 3+2 setup’s reach round the way picked, no arrow, and none before a pick (D-90)', async () => {
    await openPage({ draft: withJoinable() })
    openFolder()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    expect(viewer().tiltReach ?? null).toBeNull()
    await clickPart(facePick(3, tilted))
    expect(viewer().tiltReach).toMatchObject({ direction: tilted, frames: [], picking: true })
    expect(viewer().ownArrows).toEqual([])
  })

  it('adds a new 3+2 setup by a click in its Frames, which goes on live, its control held', async () => {
    await openPage({ draft: withJoinable() })
    openFolder()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    await clickPart(facePick(3, tilted))
    fireEvent.click(aim().getByRole('group', { name: 'Frames' }))
    expect(
      within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
        .checked,
    ).toBe(true)
    expect(aim().getByRole('group', { name: 'Frames' }).dataset['clickTarget']).toBe('live')
  })

  it('lists the setups a new 3+2 setup could take in as frames as it faces the way picked', async () => {
    await openPage({ draft: withJoinable() })
    openFolder()
    fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
    const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
    // Frames wait for the pick, offering nothing.
    expect(aim().getByRole('group', { name: 'Frames' }).dataset['clickTarget']).toBe('waiting')
    expect(aim().queryByRole('button', { name: 'Show Folder 2 on the part' })).toBeNull()
    // Picked a way none of the part's directions is, it waits: Folder 2, along +X, is beyond its
    // 90° tilt from there, so Frames offers no move.
    const away = { x: -0.6, y: 0, z: 0.8 }
    await clickPart(facePick(3, away))
    expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
    expect(aim().getByRole('group', { name: 'Frames' })).toBeInTheDocument()
    expect(aim().queryByRole('button', { name: 'Show Folder 2 on the part' })).toBeNull()
    // Picked a way 53° off +X: Folder 2 is in reach, and offered.
    await clickPart(facePick(3, { x: 0.6, y: 0, z: 0.8 }))
    expect(aim().getByRole('button', { name: 'Show Folder 2 on the part' })).toBeInTheDocument()
  })

  it('steps the frame shown with ↑ and ↓, as a click on the next row would', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    const had = within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' }))
    const row = (name: string) => had.getByRole('button', { name: `Show ${name} on the part` })
    // Machine Z and every frame lines on the reach, none standing out, no arrow.
    expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
    expect(viewer().arrows).toEqual([])
    fireEvent.click(row('Frame 1'))
    expect(viewer().tiltReach?.open).toBe(0)
    fireEvent.keyDown(row('Frame 1'), { key: 'ArrowDown' })
    expect(row('Frame 2')).toHaveAttribute('aria-pressed', 'true')
    expect(document.activeElement).toBe(row('Frame 2'))
    // The frame shown stands out alone, the others and machine Z outlined; no arrow.
    expect(viewer().tiltReach).toMatchObject({ open: 1, alone: false })
    expect(viewer().tiltReach?.frames).toHaveLength(2)
    expect(viewer().ownArrows).toEqual([])
    expect(viewer().arrows).toEqual([])
    // Past the last, nothing changes.
    fireEvent.keyDown(row('Frame 2'), { key: 'ArrowDown' })
    expect(row('Frame 2')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(row('Frame 2'), { key: 'ArrowUp' })
    expect(row('Frame 1')).toHaveAttribute('aria-pressed', 'true')
    expect(row('Frame 2')).toHaveAttribute('aria-pressed', 'false')
    // Shown no more: none stands out.
    fireEvent.click(row('Frame 1'))
    expect(viewer().tiltReach?.open).toBeNull()
  })

  it('edits a feature of a 3+2 setup from its pencil in its frame, not on the setup’s card', async () => {
    await openPage({ draft: tilting(45, [{ tag: 'c0ffee' }]) })
    await clickPart(pick(2))
    // Its pencil names the setup and the frame, as its Pinned line does.
    expect(
      within(featureSection()).getByText(/^Pinned to Folder 1 · Frame 1 · from /),
    ).toBeInTheDocument()
    fireEvent.click(
      within(featureSection()).getByRole('button', { name: 'Edit in Folder 1 · Frame 1' }),
    )
    // Frame 1 (+Z) opens with the edit; a click on the part edits it, never lists a frame.
    expect(card('Frame 1').getByRole('group', { name: 'Editing' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
    await clickPart(pick(3))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    // Save closes the frame's card, as its Confirm does.
    expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual([])
    expect(foldersOf(stub.server)[0]?.custom).toMatchObject([{ regions: [2] }])
  })

  it('puts Add frames’ list down with the top bar’s Discard, and with the card closed', async () => {
    await openPage({ draft: tilting(90) })
    openFolder()
    await clickPart(facePick(4, side))
    addListed()
    expect(await within(planTree()).findByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
    // Listed again with an edit held: Discard puts back the plan and the list, nothing holding.
    openFolder()
    await clickPart(facePick(2, up))
    expect(framesList().getByRole('list', { name: 'Frames to add' })).toBeInTheDocument()
    fireEvent.click(discardButton())
    await waitFor(() =>
      expect(within(planTree()).queryByRole('button', { name: 'Frame 1' })).toBeNull(),
    )
    expect(framesList().queryByRole('list', { name: 'Frames to add' })).toBeNull()
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
  })

  it('shows a frame no more once its card is closed and opened again', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    const had = () => within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' }))
    fireEvent.click(had().getByRole('button', { name: 'Show Frame 2 on the part' }))
    expect(viewer().tiltReach?.open).toBe(1)
    fireEvent.click(card('Folder 1').getByRole('button', { name: 'Close' }))
    openFolder()
    expect(had().getByRole('button', { name: 'Show Frame 2 on the part' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(viewer().tiltReach?.open).toBeNull()
    expect(viewer().ownArrows ?? []).toEqual([])
  })

  it('edits a hole group of a 3+2 setup from its pencil in its frame, as a feature', async () => {
    stub.model = HOLE_MODEL
    stub.sheets = HOLE_SHEETS
    await openPage({ mountAt: 'setup', draft: tilting(45, [{ tag: 'h1' }, { tag: 'h2' }]) })
    await clickPart(pick(7))
    fireEvent.click(within(featureSection()).getByRole('button', { name: 'Edit group' }))
    // Frame 1 (+Z) opens with the edit, not the setup's card.
    expect(card('Frame 1').getByText(`Editing ${EIGHTS}`)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Folder 1 details' })).toBeNull()
    await clickPart(pick(10))
    expect(card('Frame 1').getByText('1 hole to take out')).toBeInTheDocument()
    fireEvent.click(footerButton('Take 1 hole out'))
    expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull()
    await applyPlan()
    expect(foldersOf(stub.server)[0]?.features).toEqual(['h1'])
    // Taken out of Frame 1, which Add back pins it in again.
    expect(stub.server?.holeSplits).toEqual([
      { regions: [9, 10], preparationId: 'prep-1', from: frameIdOf('f1', up) },
    ])
  })

  it('edits a hole group from the feature box in its frame, another setup open', async () => {
    stub.model = HOLE_MODEL
    stub.sheets = HOLE_SHEETS
    const tilted = tilting(45, [{ tag: 'h1' }, { tag: 'h2' }])
    // A hole is pinned in one setup at most: Top holds another hole, the 3+2 setup the group.
    const top = {
      ...tilted.setups[0]!,
      id: 'f0',
      name: 'Top',
      machineProfileId: '',
      process: '3axis' as const,
      features: [{ tag: 'h3' }],
    }
    await openPage({ mountAt: 'setup', draft: { ...tilted, setups: [top, ...tilted.setups] } })
    // Top open, the group picked from Frame 1's rows: Frame 1 opens with the edit.
    fireEvent.click(await within(planTree()).findByRole('radio', { name: 'Make Top active' }))
    fireEvent.click(await within(planTree()).findByRole('button', { name: 'Expand Frame 1' }))
    fireEvent.click(await within(planTree()).findByRole('button', { name: EIGHTS }))
    fireEvent.click(within(featureSection()).getByRole('button', { name: 'Edit group' }))
    // Frame 1 opens with the edit; Top's card, open before, does not take it.
    expect(card('Frame 1').getByText(`Editing ${EIGHTS}`)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Top details' })).toBeNull()
  })

  it('asks Toolpath for no tilt read as a hole group is edited in a frame; a feature staged there asks', async () => {
    stub.model = HOLE_MODEL
    stub.sheets = HOLE_SHEETS
    await openPage({ mountAt: 'setup', draft: tilting(45, [{ tag: 'h1' }, { tag: 'h2' }]) })
    await clickPart(pick(7))
    fireEvent.click(within(featureSection()).getByRole('button', { name: 'Edit group' }))
    expect(card('Frame 1').getByText(`Editing ${EIGHTS}`)).toBeInTheDocument()
    // The edit only takes holes out: nothing it does reads the part at the setup's tilt.
    await clickPart(pick(10))
    expect(card('Frame 1').getByText('1 hole to take out')).toBeInTheDocument()
    expect(stub.tilts).toEqual([])
    fireEvent.click(card('Frame 1').getByRole('button', { name: 'Discard' }))
    // A feature staged in the frame is an edit that does.
    await clickPart(pick(11))
    await waitFor(() => expect(stub.tilts).toEqual([['dmu']]))
  })

  it('edits a hole group from its row’s pencil under a frame, in that frame', async () => {
    stub.model = HOLE_MODEL
    stub.sheets = HOLE_SHEETS
    await openPage({ mountAt: 'setup', draft: tilting(45, [{ tag: 'h1' }, { tag: 'h2' }]) })
    openFolder()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 1' }))
    fireEvent.click(within(planTree()).getByRole('button', { name: `Edit ${EIGHTS}` }))
    expect(card('Frame 1').getByText(`Editing ${EIGHTS}`)).toBeInTheDocument()
  })

  it('makes only the frame shown stand out where a listed frame shares a number with one it has', async () => {
    const back = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, candidateDirections: [up, side, back] }
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    // Frame 1 listed to go: a frame listed from −Y is named Frame 2, as the +X one it has is.
    const had = within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' }))
    fireEvent.click(had.getByRole('button', { name: 'Remove Frame 1' }))
    await clickPart(facePick(5, back))
    const added = within(await framesList().findByRole('list', { name: 'Frames to add' }))
    fireEvent.click(added.getByRole('button', { name: 'Show Frame 2 on the part' }))
    const reach = viewer().tiltReach!
    expect(reach.frames.map(({ label }) => label)).toEqual(['1', '2', '2'])
    // The −Y line stands out, not the +X one numbered as it is.
    expect(
      reach.frames
        .filter((_, at) => markerLook(reach, at) === 'open')
        .map(({ direction }) => direction),
    ).toEqual([back])
  })

  it('shows what you click on a face a frame it has faces already: its feature selected, its frame alone, over Show Frame N, nothing listed', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    // Frame 2 shown from the card first: the whole reach, Frame 2 standing out.
    fireEvent.click(
      within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' })).getByRole(
        'button',
        { name: 'Show Frame 2 on the part' },
      ),
    )
    expect(viewer().tiltReach).toMatchObject({ open: 1, alone: false })
    // Then a face of the pocket, held in Frame 1, clicked on the model: the last click wins.
    await clickPart(facePick(2, up))
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: up, label: '1' }],
      open: 0,
      alone: true,
    })
    expect(screen.queryByRole('group', { name: 'Frames to add' })).toBeNull()
    expect(screen.queryByRole('list', { name: 'Frames to add' })).toBeNull()
    expect(discardButton()).toBeDisabled()
  })

  it('selects nothing on a face a frame it has faces while frames are listed: they stay, Confirm or Discard asked first', async () => {
    const back = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, candidateDirections: [up, side, back] }
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    await clickPart(facePick(5, back))
    expect(await framesList().findByRole('list', { name: 'Frames to add' })).toBeInTheDocument()
    await clickPart(facePick(2, up))
    expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    expect(framesList().getByRole('list', { name: 'Frames to add' })).toBeInTheDocument()
    expect(card('Folder 1').getByText('Confirm or Discard first.')).toBeInTheDocument()
  })

  it('selects the feature of the frame the face faces first, where the face is in features of several frames', async () => {
    // Face 2 is the pocket's, cut from +Z (Frame 1), and a rim's, cut from +X (Frame 2).
    const rim = { tag: 'rim', featureType: 'face', regionIdxs: [2], machiningDirection: side }
    stub.model = { ...MODEL, features: [...MODEL.features, rim] }
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'rim', direction: side }]) })
    openFolder()
    // Clicked by its +X axis: the rim, Frame 2's, not the pocket.
    await clickPart(facePick(2, side))
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: side, label: '2' }],
      open: 0,
      alone: true,
    })
  })

  it('drops the question of a setup facing a face once a face of a frame it has is clicked', async () => {
    const drawn = tilting(90, [{ tag: 'c0ffee' }])
    const [first] = drawn.setups
    const other = {
      ...first!,
      id: 'side',
      name: 'Folder 2',
      process: '3axis' as const,
      direction: side,
      features: [{ tag: 'slot' }],
    }
    await openPage({ draft: { ...drawn, setups: [first!, other] } })
    openFolder()
    await clickPart(facePick(4, side))
    expect(
      await card('Folder 1').findByRole('group', { name: 'Setup faces this way' }),
    ).toBeInTheDocument()
    // The pocket's face, Frame 1's: the pocket selected, the question gone with the click.
    await clickPart(facePick(2, up))
    expect(featureHeading(/^Pocket$/)).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(card('Folder 1').queryByRole('group', { name: 'Setup faces this way' })).toBeNull()
  })

  it('keeps the feature selected when a face of it is clicked on the model, though the face is another feature’s too', async () => {
    // Face 3 is the pocket's and the floor's, both held in Frame 1.
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'floor' }]) })
    openFolder()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 1' }))
    fireEvent.click(
      within(planTree())
        .getAllByRole('button', { name: 'Face' })
        .find((each) => each.hasAttribute('data-tree-row'))!,
    )
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
    await clickPart(facePick(3, up, 'round'))
    expect(featureHeading(/^Face$/)).toBeInTheDocument()
  })

  it('shows the frame a face faces where the setup holds no feature there: the whole reach, that frame standing out, nothing listed', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }]) })
    openFolder()
    // Face 2 is the pocket's, left to Toolpath; it faces +Z, Frame 1's way.
    await clickPart(facePick(2, up))
    expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    expect(viewer().tiltReach).toMatchObject({ open: 0, alone: false })
    expect(viewer().tiltReach?.frames.map(({ direction }) => direction)).toEqual([up, side])
    expect(
      within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' })).getByRole(
        'button',
        { name: 'Show Frame 1 on the part' },
      ),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(framesList().queryByRole('list', { name: 'Frames to add' })).toBeNull()
    expect(discardButton()).toBeDisabled()
  })

  it('names a frame added by a click by its direction, and undoes it in one step', async () => {
    await openPage({ draft: tilting(90) })
    openFolder()
    await clickPart(facePick(4, side))
    addListed()
    fireEvent.click(await within(planTree()).findByRole('radio', { name: 'Make Frame 1 active' }))
    expect(card('Frame 1').getByText('+X')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(within(planTree()).queryByRole('button', { name: 'Frame 1' })).toBeNull(),
    )
    expectNothingHeld()
  })

  it('has no Adopt box, its features taken out from their rows in the tree', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    // No Adopt box on a 3+2 setup's card: its features are its frames' rows.
    expect(card('Folder 1').queryByRole('group', { name: 'Adopt' })).toBeNull()
    // The pocket's row, under its frame: Frame 1, from +Z.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 1' }))
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Take Pocket out' }))
    await applyPlan()
    expect(stub.server?.setups[0]?.features).toEqual([{ tag: 'slot', direction: side }])
  })

  it('shows a tilted feature in a frame of its own, opened on its card, and the last one out takes the frame', async () => {
    await openPage({ draft: tilting(90) })
    openFolder()
    // The slot, read from +X: a click on its face lists a frame facing it, added on Confirm.
    await clickPart(facePick(4, side))
    addListed()
    expect(await within(planTree()).findByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
    // Its feature added in the frame: the face clicked again there, confirmed.
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
    await clickPart(facePick(4, side))
    fireEvent.click(footerButton('Confirm'))
    // Confirm closes the frame's card.
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull(),
    )
    openFolder()
    // Its reach is drawn round the part with its machine Z line, no arrow: a marker for the frame.
    expect(viewer().tiltReach).toMatchObject({
      direction: up,
      maxTiltDeg: 90,
      frames: [{ direction: side, label: '1' }],
      open: null,
      alone: false,
    })
    expect(viewer().arrows).toEqual([])
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
    // The frame open, its marker stands out.
    expect(viewer().tiltReach?.open).toBe(0)
    const frame = card('Frame 1')
    expect(frame.getByText('Frame · 1 feature')).toBeInTheDocument()
    expect(frame.getByText('Tool Z')).toBeInTheDocument()
    expect(frame.getByText('+X')).toBeInTheDocument()
    expect(frame.queryByRole('button', { name: 'Pick on part' })).toBeNull()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Take Open pocket out' }))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull(),
    )
    expect(card('Folder 1').getByText('Setup · no features')).toBeInTheDocument()
    // Back to the plan as saved: nothing is held, and the frame's row is gone.
    expect(within(planTree()).queryByRole('button', { name: 'Frame 1' })).toBeNull()
    expectNothingHeld()
  })

  it('colours each row its own: the setup and its frame facing its way one, each other frame its own', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    // The pocket, from +Z (Frame 1, as the setup), in +Z's colour 1; the slot, from +X (Frame 2), 2.
    expect(paintOf(2)?.color).toBe(1)
    expect(paintOf(4)?.color).toBe(2)
    expect(treeGlyphColor('Folder 1')).toBe('rgb(0, 0, 1)')
    expect(treeGlyphColor('Frame 1')).toBe('rgb(0, 0, 1)')
    expect(treeGlyphColor('Frame 2')).toBe('rgb(0, 0, 2)')
    const user = userEvent.setup()
    // The setup picked the slot's frame's colour: the setup's id keeps it, for it and Frame 1, and
    // the frame, coloured automatically, moves to the first no row has.
    await user.click(within(planTree()).getByRole('button', { name: 'Colour of Folder 1' }))
    await user.click(screen.getByRole('button', { name: /^Colour #000002/ }))
    await waitFor(() => expect(paintOf(2)?.color).toBe(2))
    expect(treeGlyphColor('Frame 1')).toBe('rgb(0, 0, 2)')
    expect(treeGlyphColor('Frame 2')).toBe('rgb(0, 0, 1)')
    expect(paintOf(4)?.color).toBe(1)
    // A frame's colour picked by the same picker, under its own id.
    await user.click(within(planTree()).getByRole('button', { name: 'Colour of Frame 2' }))
    await user.click(screen.getByRole('button', { name: 'Colour #000005' }))
    await waitFor(() => expect(paintOf(4)?.color).toBe(5))
    expect(stub.rowColorSaves).toEqual([
      { row: 'f1', color: 2 },
      { row: frameIdOf('f1', side), color: 5 },
    ])
    // Each frame's line and marker round the part in its colour, the cap in the setup's.
    openFolder()
    expect(viewer().tiltReach).toMatchObject({
      color: 2,
      frames: [
        { direction: up, label: '1', color: 2 },
        { direction: side, label: '2', color: 5 },
      ],
    })
    // The frame card's header and its direction's dot too.
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 2 active' }))
    const frameCard = screen.getByRole('region', { name: 'Frame 2 details' })
    expect(frameCard.querySelector<SVGElement>('header svg[style]')?.style.color).toBe(
      'rgb(0, 0, 5)',
    )
    expect(
      frameCard.querySelector<HTMLElement>('span.rounded-full[style]')?.style.backgroundColor,
    ).toBe('rgb(0, 0, 5)')
  })

  /** The icon colour of the tree's row of `id`: a setup's, or a frame's (`frameIdOf`). */
  const rowGlyph = (id: string) =>
    document
      .querySelector(`[data-folder-row="${CSS.escape(id)}"]`)
      ?.querySelector<SVGElement>('svg[style]')?.style.color
  const down = { x: 0, y: -1, z: 0 }

  it('gives a frame a colour no other row has, not another 3+2 setup’s frame facing its way', async () => {
    const drawn = tilting(90, [{ tag: 'slot', direction: side }])
    const first = drawn.setups[0]!
    const second = {
      ...first,
      id: 'f2',
      name: 'Folder 2',
      direction: down,
      features: [],
      frames: [side],
    }
    await openPage({ draft: { ...drawn, setups: [first, second] } })
    const colours = [
      rowGlyph('f1'),
      rowGlyph(frameIdOf('f1', side)),
      rowGlyph('f2'),
      rowGlyph(frameIdOf('f2', side)),
    ]
    // +Z its own 1, Folder 1's +X frame its own 2; then the first free, for −Y (none of the part's)
    // and Folder 2's +X frame.
    expect(colours).toEqual(['rgb(0, 0, 1)', 'rgb(0, 0, 2)', 'rgb(0, 0, 3)', 'rgb(0, 0, 4)'])
  })

  it('gives a 3 axis setup facing a frame’s way a colour of its own', async () => {
    const drawn = tilting(90, [{ tag: 'slot', direction: side }])
    const other = planOfFolders([
      { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
    ]).setups[0]!
    await openPage({ draft: { ...drawn, setups: [...drawn.setups, other] } })
    expect(rowGlyph(frameIdOf('f1', side))).toBe('rgb(0, 0, 2)')
    expect(rowGlyph('f2')).toBe('rgb(0, 0, 3)')
  })

  it('draws 3 axis setups facing different ways in their directions’ own colours, as always', async () => {
    const twoWays = {
      ...draftOf(),
      ...planOfFolders([
        ...foldersOf(draftOf()),
        { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
      ]),
    }
    await openPage({ draft: twoWays })
    expect([rowGlyph('f1'), rowGlyph('f2')]).toEqual(['rgb(0, 0, 1)', 'rgb(0, 0, 2)'])
  })

  it('gives a colour picked for a direction before rows to the first row facing it, a row’s own pick first', async () => {
    const drawn = tilting(90, [{ tag: 'slot', direction: side }])
    const other = planOfFolders([
      { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
    ]).setups[0]!
    const draft = { ...drawn, setups: [...drawn.setups, other] }
    const old = { ...PART, directionColors: [{ direction: side, color: 7 }] }
    const { unmount } = await openPage({ part: old, draft })
    // Folder 1's +X frame comes first: it takes 7; Folder 2, facing +X too, its own unique colour.
    expect(rowGlyph(frameIdOf('f1', side))).toBe('rgb(0, 0, 7)')
    expect(rowGlyph('f2')).toBe('rgb(0, 0, 2)')
    unmount()
    // The frame's own pick wins: the direction's goes on to Folder 2.
    const picked = { ...old, rowColors: [{ row: frameIdOf('f1', side), color: 9 }] }
    await openPage({ part: picked, draft })
    expect(rowGlyph(frameIdOf('f1', side))).toBe('rgb(0, 0, 9)')
    expect(rowGlyph('f2')).toBe('rgb(0, 0, 7)')
  })

  describe('rows of frames removed and edited from the tree', () => {
    const back = { x: 0, y: -1, z: 0 }
    const own = (region: number, direction?: typeof up): DraftSetup['features'][number] => ({
      custom: { regions: [region], preparationId: 'prep-1' },
      ...(direction ? { direction } : {}),
    })
    const expandAll = () =>
      within(planTree())
        .queryAllByRole('button', { name: /^Expand Frame/ })
        .forEach((each) => fireEvent.click(each))
    const customRows = () =>
      within(planTree())
        .getAllByRole('button', { name: /\(custom\)|Custom feature/ })
        .filter((each) => each.hasAttribute('data-tree-row'))
    const regionsLeft = () =>
      stub.server?.setups[0]?.features.flatMap((feature) =>
        'custom' in feature ? feature.custom.regions : [],
      )

    it('takes out the own features picked in two frames, and no other', async () => {
      stub.model = { ...MODEL, candidateDirections: [up, side, back] }
      await openPage({
        draft: tilting(90, [own(4, side), own(5, back), own(2, side), own(3, back)]),
      })
      expandAll()
      const rows = customRows()
      expect(rows).toHaveLength(4)
      // Frame 1 (+X) lists regions 4 and 2; Frame 2 (−Y) 5 and 3: the first of each.
      fireEvent.click(rows[0]!, { metaKey: true })
      fireEvent.click(rows[2]!, { metaKey: true })
      expect([...(viewer().pickedRegions ?? [])].sort((a, b) => a - b)).toEqual([4, 5])
      fireEvent.keyDown(window, { key: 'Delete' })
      await applyPlan()
      expect(regionsLeft()).toEqual([2, 3])
    })

    it('opens a frame’s own feature for editing from its pencil in the tree', async () => {
      await openPage({ draft: tilting(90, [own(4, side)]) })
      expandAll()
      const [feature] = customRows()
      fireEvent.click(
        within(feature!.closest('li')!).getByRole('button', {
          name: `Edit ${feature!.textContent}`,
        }),
      )
      expect(screen.getByRole('group', { name: 'Editing' })).toHaveTextContent(
        `Editing ${feature!.textContent}`,
      )
      expect(screen.getByRole('region', { name: 'Frame 1 details' })).toBeInTheDocument()
    })
  })

  describe('a removal or a move that would join two setups held one way', () => {
    const JOINED =
      'Folder 1 and Folder 3 would hold the part the same way, one after the other on the same machine, tool crib and workholding. Change one’s direction or workholding first.'
    /** Three setups held +Z: the first and the third alike, the second another way. */
    const between = (features: DraftSetup['features'] = []): PlanDraft => {
      const drawn = draftOf()
      const first = drawn.setups[0]!
      return {
        ...drawn,
        setups: [
          { ...first, features },
          { ...first, id: 'f2', name: 'Folder 2', workholding: 'thinAir' as const },
          { ...first, id: 'f3', name: 'Folder 3' },
        ],
      }
    }
    const openSecond = () =>
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    const expectUnchanged = () => {
      expect(screen.getByRole('region', { name: 'Folder 2 details' })).toBeInTheDocument()
      expectNothingHeld()
    }

    it('says why the row’s Delete was refused, its card still open', async () => {
      await openPage({ draft: between() })
      openSecond()
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Actions for Folder 2' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete setup' }))
      expect(await screen.findByText(JOINED)).toBeInTheDocument()
      expectUnchanged()
    })

    it('says why the Delete key was refused, its card still open', async () => {
      await openPage({ draft: between() })
      openSecond()
      fireEvent.keyDown(window, { key: 'Delete' })
      const asked = await screen.findByRole('alertdialog')
      fireEvent.click(within(asked).getByRole('button', { name: /^Delete|^Remove/ }))
      expect(await screen.findByText(JOINED)).toBeInTheDocument()
      expectUnchanged()
    })

    it('takes out nothing picked with it: the rows go together or not at all', async () => {
      await openPage({
        draft: between([{ custom: { regions: [5], preparationId: 'prep-1' } }]),
      })
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Folder 1' }))
      openSecond()
      // The first pick takes the open setup's row along.
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Custom feature' }), {
        metaKey: true,
      })
      fireEvent.keyDown(window, { key: 'Delete' })
      const asked = await screen.findByRole('alertdialog')
      fireEvent.click(within(asked).getByRole('button', { name: /^Delete|^Remove/ }))
      expect(await screen.findByText(JOINED)).toBeInTheDocument()
      expect(within(planTree()).getByRole('button', { name: 'Custom feature' })).toBeInTheDocument()
      expectUnchanged()
    })

    it('says why Alt+↑ was refused', async () => {
      await openPage({ draft: between() })
      openSecond()
      fireEvent.keyDown(window, { key: 'ArrowUp', altKey: true })
      expect(await screen.findByText(JOINED)).toBeInTheDocument()
      expectUnchanged()
    })
  })

  describe('the features of the directions its machine tilts to', () => {
    const tilted = { x: 0.5, y: 0, z: Math.sqrt(3) / 2 }
    /**
     * The part read for `maxTiltDeg`, with a blind hole on face 5 read 30° toward +X, and
     * `discovered` the directions Toolpath detected, where the report says.
     */
    const readAt = (maxTiltDeg: number | null, discovered?: Array<typeof up>) => {
      stub.model = {
        ...MODEL,
        ...(discovered ? { discoveredDirections: discovered } : {}),
        maxTiltDeg,
        tiltDirections: maxTiltDeg === null ? [] : [tilted],
        features: [
          ...MODEL.features,
          ...(maxTiltDeg === null
            ? []
            : [
                {
                  tag: 'b10b',
                  featureType: 'blind_hole',
                  regionIdxs: [5],
                  machiningDirection: tilted,
                },
              ]),
        ],
      } as typeof MODEL
    }
    it('asks for the part read at its machine’s tilt only as a face is first clicked on its card, adding meanwhile', async () => {
      readAt(null)
      await openPage({ draft: tilting(45) })
      openFolder()
      // Opening the page or the setup is no ask: each is a metered analysis.
      expect(stub.tilts).toEqual([])
      await clickPart(facePick(2, up))
      await waitFor(() => expect(stub.tilts).toEqual([['dmu']]))
      expect(card('Folder 1').getByRole('status')).toHaveTextContent('Analyzing…')
      addListed()
      expect(await within(planTree()).findByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
      // Clicked again while on its way: asked once.
      await clickPart(facePick(4, { x: 0.5, y: 0, z: Math.sqrt(3) / 2 }))
      expect(stub.tilts).toHaveLength(1)
    })

    it('asks nothing as its card opens', async () => {
      readAt(null)
      await openPage({ draft: tilting(45) })
      openFolder()
      expect(stub.tilts).toEqual([])
    })

    it('says a refused ask failed, with Retry, and asks again only by it', async () => {
      readAt(null)
      stub.answerTilt = () => Promise.reject(new Error('Toolpath is down.'))
      await openPage({ draft: tilting(45) })
      openFolder()
      await clickPart(facePick(2, up))
      expect(
        await card('Folder 1').findByText('Toolpath could not analyze this setup’s tilts'),
      ).toBeInTheDocument()
      expect(card('Folder 1').getByText('Last try: Toolpath is down.')).toBeInTheDocument()
      // A face read from its own way, no frame there yet: not asked again.
      await clickPart(facePick(4, { x: 0.5, y: 0, z: Math.sqrt(3) / 2 }))
      expect(stub.tilts).toHaveLength(1)
      fireEvent.click(card('Folder 1').getByRole('button', { name: 'Retry analysis' }))
      expect(stub.tilts).toHaveLength(2)
    })

    it('reads the part as before its tilt was read wherever no 3+2 setup adds from it', async () => {
      /** What the page shows of the part, its tilt read at `maxTiltDeg`. */
      const shownAt = async (maxTiltDeg: number | null) => {
        readAt(maxTiltDeg)
        const rendered = await openPage({ draft: tilting(45) })
        const decides = within(planTree())
          .getByRole('button', { name: /^Toolpath Decides, / })
          .getAttribute('aria-label')
        const without = [...(viewer().withoutFeatures ?? [])]
        // Inspect: a click on face 5, read only from the tilt direction, names nothing of it.
        await clickPart(pick(5))
        const named = screen.queryByText('Blind hole') !== null
        atStage('review')
        const list = listButton().getAttribute('aria-label')
        rendered.unmount()
        return { decides, without, named, list }
      }
      const before = await shownAt(null)
      const after = await shownAt(45)
      expect(after).toEqual({ ...before, without: ['b10b'] })
      expect(after.named).toBe(false)
    })

    it('keeps a tilt direction’s features apart where Toolpath detected it as a direction too', async () => {
      const decides = () =>
        within(planTree())
          .getByRole('button', { name: /^Toolpath Decides, / })
          .getAttribute('aria-label')
      const open = async (maxTiltDeg: number | null) => {
        readAt(maxTiltDeg, [up, side, tilted])
        return openPage({ draft: tilting(45) })
      }
      const { unmount } = await open(null)
      const before = decides()
      unmount()
      await open(45)
      // Out of coverage, the viewer's picks and a click in Inspect, as with the tilt never read.
      expect(decides()).toBe(before)
      expect(viewer().withoutFeatures).toEqual(['b10b'])
      await clickPart(pick(5))
      expect(screen.queryByText('Blind hole')).toBeNull()
      // Offered in a 3+2 setup's frame still, and named there by the type it was picked as.
      openFolder()
      await clickPart(facePick(5, tilted))
      addListed()
      fireEvent.click(await within(planTree()).findByRole('radio', { name: 'Make Frame 1 active' }))
      await clickPart(facePick(5, tilted))
      fireEvent.click(footerButton('Confirm'))
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull(),
      )
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      expect(planTree().textContent).toContain('1Blind hole')
      await applyPlan()
      expect(stub.server?.setups[0]?.features).toEqual([
        {
          custom: { regions: [5], preparationId: 'prep-1', featureType: 'blind_hole' },
          direction: tilted,
        },
      ])
    })

    it('never passes the viewer a tilt direction’s index for a detected one not analyzed', async () => {
      const down = { x: 0, y: -1, z: 0 }
      readAt(45, [up, side, down])
      const drawn = tilting(45, [
        {
          custom: { regions: [5], preparationId: 'prep-1', featureType: 'blind_hole' },
          direction: tilted,
        },
      ])
      const first = drawn.setups[0]!
      await openPage({
        draft: {
          ...drawn,
          setups: [
            first,
            {
              ...first,
              id: 'f2',
              name: 'Folder 2',
              direction: down,
              process: '3axis' as const,
              features: [],
            },
          ],
        },
      })
      // −Y has no features in the report: nothing to scope.
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
      expect(viewer().activeDirection).toBeNull()
      // The report's one tilt direction is past its two analyzed ones, as the viewer counts them.
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      expect(viewer().activeDirection).toBe(2)
    })

    it('reads machines that failed to load as a failed read with Retry, never as tilting none', async () => {
      readAt(45)
      stub.machinesFail = 1
      await openPage({ draft: tilting(45) })
      await waitFor(() => expect(messages()).toContain('The machines could not be read.'))
      openFolder()
      // No rules on machines unread: nothing read as every machine tilting none, nothing asked.
      await clickPart(pick(5))
      expect(stub.tilts).toEqual([])
      fireEvent.click(
        within(document.getElementById('plan-messages')!).getByRole('button', { name: 'Retry' }),
      )
      await waitFor(() => expect(messages()).not.toContain('The machines could not be read.'))
      openFolder()
      await clickPart(facePick(5, tilted))
      addListed()
      expect(await within(planTree()).findByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
    })

    it('asks nothing as a frame opens, its tools up at once', async () => {
      readAt(null)
      await openPage({ draft: tilting(45, [{ tag: 'planned' }]) })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      expect(card('Frame 1').getByRole('button', { name: 'Create/Edit' })).toBeInTheDocument()
      expect(stub.tilts).toEqual([])
    })

    const openFrame = () =>
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
    const UNREAD = /No feature reads region/
    const sideFrame = (): PlanDraft => tilting(45, [{ tag: 'slot', direction: side }])

    it('says in a frame opened meanwhile that its analysis is on its way', async () => {
      readAt(null)
      await openPage({ draft: sideFrame() })
      openFolder()
      await clickPart(facePick(2, up))
      await waitFor(() => expect(stub.tilts).toEqual([['dmu']]))
      fireEvent.click(card('Folder 1').getByRole('button', { name: 'Discard' }))
      openFrame()
      expect(card('Frame 1').getByRole('status')).toHaveTextContent('Analyzing…')
      expect(stub.tilts).toHaveLength(1)
    })

    it.each([
      ['a tilt direction', tilted],
      ['a direction analyzed', side],
    ])(
      'asks once from a frame of %s, on the first click, though nothing there reads the face',
      async (_, way) => {
        readAt(null)
        const drawn = tilting(45)
        const setups = [{ ...drawn.setups[0]!, frames: [way] }]
        await openPage({ draft: { ...drawn, setups } })
        openFrame()
        expect(stub.tilts).toEqual([])
        await clickPart(pick(5))
        expect(stub.tilts).toEqual([['dmu']])
        expect(card('Frame 1').getByRole('status')).toHaveTextContent('Analyzing…')
        expect(screen.queryByText(UNREAD)).toBeNull()
        await clickPart(pick(5))
        expect(stub.tilts).toHaveLength(1)
        // Never that no feature reads it, before the analysis that would say so.
        expect(screen.queryByText(UNREAD)).toBeNull()
      },
    )

    it('asks from a frame as a feature is staged in it, or Selection Mode switched', async () => {
      readAt(null)
      const { unmount } = await openPage({ draft: sideFrame() })
      openFrame()
      await clickPart(pick(4))
      await waitFor(() => expect(stub.tilts).toEqual([['dmu']]))
      unmount()
      stub.tilts = []
      await openPage({ draft: sideFrame() })
      openFrame()
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Create/Edit' }))
      await waitFor(() => expect(stub.tilts).toEqual([['dmu']]))
    })

    it('shows a failed analysis in a frame with Retry, sending nothing by itself', async () => {
      readAt(null)
      stub.answerTilt = () => Promise.reject(new Error('Toolpath is down.'))
      const drawn = tilting(45)
      const setups = [{ ...drawn.setups[0]!, frames: [tilted] }]
      await openPage({ draft: { ...drawn, setups } })
      openFrame()
      await clickPart(pick(5))
      expect(
        await card('Frame 1').findByText('Toolpath could not analyze this setup’s tilts'),
      ).toBeInTheDocument()
      await clickPart(pick(5))
      await clickPart(pick(4))
      expect(stub.tilts).toHaveLength(1)
      expect(screen.queryByText(UNREAD)).toBeNull()
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Retry analysis' }))
      expect(stub.tilts).toHaveLength(2)
    })

    it('says no feature reads a face from a frame once the part is read at the tilt', async () => {
      readAt(90)
      const drawn = tilting(90)
      const setups = [{ ...drawn.setups[0]!, frames: [{ x: 0, y: 1, z: 0 }] }]
      await openPage({ draft: { ...drawn, setups } })
      openFrame()
      await clickPart(pick(5))
      expect(screen.getByText(/No feature reads region 5 from \+Y/)).toBeInTheDocument()
      expect(stub.tilts).toEqual([])
    })

    it('asks for the larger tilt of two 3+2 setups, naming both machines', async () => {
      const two = (): PlanDraft => {
        const drawn = tilting(45)
        stub.machines = [...stub.machines, machine('dmu2', 'DMU 65', ['3axis', '3+2'], 60)]
        const first = drawn.setups[0]!
        return {
          ...drawn,
          setups: [
            first,
            { ...first, id: 'f2', name: 'Folder 2', machineProfileId: 'dmu2', direction: side },
          ],
        }
      }
      // Read at the first setup's tilt, the second's is more.
      readAt(45)
      const { unmount } = await openPage({ draft: two() })
      openFolder()
      await clickPart(facePick(2, up))
      await waitFor(() => expect(stub.tilts).toEqual([['dmu', 'dmu2']]))
      unmount()
      stub.tilts = []
      readAt(60)
      await openPage({ draft: two() })
      openFolder()
      await clickPart(facePick(2, up))
      expect(stub.tilts).toEqual([])
    })

    it('asks nothing after the machine a setup has is picked again, whatever changes next', async () => {
      readAt(null)
      await openPage({ draft: tilting(45) })
      openFolder()
      fireEvent.click(card('Folder 1').getByRole('button', { name: 'Machine' }))
      fireEvent.click(await screen.findByRole('option', { name: 'DMU 50' }))
      const grip = () => card('Folder 1').getByRole('spinbutton', { name: /Min grip/ })
      fireEvent.change(grip(), { target: { value: '4' } })
      fireEvent.blur(grip())
      await waitFor(() => expect(discardButton()).not.toBeDisabled())
      expect(stub.tilts).toEqual([])
    })

    it('asks nothing after a machine pick that was not taken, whatever changes next', async () => {
      readAt(null)
      const draft = tilting(45)
      stub.machines = [...stub.machines, machine('dmu2', 'DMU 65', ['3axis', '3+2'], 60)]
      await openPage({ draft })
      openFolder()
      fireEvent.click(card('Folder 1').getByRole('button', { name: 'Machine' }))
      const option = await screen.findByRole('option', { name: 'DMU 65' })
      // The plan turns read-only with the list open: the pick is not taken.
      showPart(shown.part, true)
      fireEvent.click(option)
      showPart(shown.part, false)
      // Another change to the draft: the setup's vise grip.
      const grip = () => card('Folder 1').getByRole('spinbutton', { name: /Min grip/ })
      fireEvent.change(grip(), { target: { value: '4' } })
      fireEvent.blur(grip())
      await waitFor(() => expect(discardButton()).not.toBeDisabled())
      expect(stub.tilts).toEqual([])
    })

    it('asks as a setup turns 3+2, saying so in its Adopt box, not as the page opens', async () => {
      readAt(null)
      const draft = tilting(45)
      await openPage({
        draft: { ...draft, setups: draft.setups.map((setup) => ({ ...setup, process: '3axis' })) },
      })
      openFolder()
      expect(stub.tilts).toEqual([])
      fireEvent.click(screen.getByRole('radio', { name: '3+2' }))
      await waitFor(() => expect(stub.tilts).toEqual([['dmu']]))
      expect(card('Folder 1').getByRole('status')).toHaveTextContent('Analyzing…')
    })

    it('asks as a 3+2 setup’s machine is changed to one that tilts more than the report was read at', async () => {
      readAt(45)
      const draft = tilting(45)
      stub.machines = [...stub.machines, machine('dmu2', 'DMU 65', ['3axis', '3+2'], 60)]
      await openPage({ draft })
      openFolder()
      expect(stub.tilts).toEqual([])
      fireEvent.click(card('Folder 1').getByRole('button', { name: 'Machine' }))
      fireEvent.click(await screen.findByRole('option', { name: 'DMU 65' }))
      await waitFor(() => expect(stub.tilts).toEqual([['dmu2']]))
    })

    it('shows a new 3+2 setup’s Frames waiting for its Z axis, and adds it, its reach drawn and Frames live, once picked', async () => {
      const drawn = tilting(45)
      stub.machines = [machine('dmu', 'DMU 50', ['3+2'], 45)]
      await openPage({
        part: {
          ...PART,
          assemblyDefaults: { machineProfileId: 'dmu', toolCrib: [], workholding: null },
        },
        draft: {
          ...drawn,
          setups: drawn.setups.map((setup) => ({ ...setup, machineProfileId: 'dmu' })),
        },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
      // 3+2, as the setup above it: Frames below its settings, not Selection Mode, waiting.
      expect(aim().getByRole('group', { name: 'Frames' }).dataset['clickTarget']).toBe('waiting')
      expect(aim().queryByRole('group', { name: 'Selection Mode' })).toBeNull()
      expect(viewer().tiltReach).toBeNull()
      // Added at once, its own card going on with Frames live, its reach drawn round the way picked.
      await clickPart(facePick(3, side))
      expect(viewer().tiltReach).toMatchObject({ direction: side, frames: [] })
      expect(
        within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Setup 1 active' })
          .checked,
      ).toBe(true)
      expect(aim().getByRole('group', { name: 'Frames' }).dataset['clickTarget']).toBe('live')
      expect(aim().getByText('No frames yet.')).toBeInTheDocument()
    })

    it('offers Flip on a new 3+2 setup’s card for a hole picked, which waits for Add setup (D-51)', async () => {
      const drawn = tilting(45)
      stub.machines = [machine('dmu', 'DMU 50', ['3+2'], 45)]
      await openPage({
        part: {
          ...PART,
          assemblyDefaults: { machineProfileId: 'dmu', toolCrib: [], workholding: null },
        },
        draft: {
          ...drawn,
          setups: drawn.setups.map((setup) => ({ ...setup, machineProfileId: 'dmu' })),
        },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
      await clickPart(facePick(3, side, 'round'))
      expect(within(planTree()).queryByRole('radio', { name: 'Make Setup 1 active' })).toBeNull()
      expect(aim().getByRole('group', { name: 'Machine Z axis' }).dataset['clickTarget']).toBe(
        'live',
      )
      fireEvent.click(aim().getByRole('button', { name: 'Flip' }))
      expect(aim().getByText('Aligned with Region 3, flipped')).toBeInTheDocument()
    })

    it('starts a first setup on a machine that runs 3+2 alone as 3+2, its Frames on its card', async () => {
      readAt(null)
      stub.machines = [machine('dmu', 'DMU 50', ['3+2'], 45)]
      await openPage({
        // Opened in Plan Part: moved back from Review Plan, the plan reviewed would come with it.
        mountAt: 'setup',
        part: {
          ...PART,
          assemblyDefaults: { machineProfileId: 'dmu', toolCrib: [], workholding: null },
        },
        draft: { ...draftOf(), ...planOfFolders([]) },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      const aim = () => within(screen.getByRole('region', { name: 'Setup 1 details' }))
      expect(aim().getByRole('radio', { name: '3+2' })).toHaveAttribute('aria-checked', 'true')
      expect(aim().getByRole('group', { name: 'Frames' }).dataset['clickTarget']).toBe('waiting')
      expect(aim().queryByRole('group', { name: 'Selection Mode' })).toBeNull()
      await clickPart(facePick(3, side))
      expect(aim().getByRole('group', { name: 'Frames' }).dataset['clickTarget']).toBe('live')
      // Its tilt asked once, as it is added.
      await waitFor(() => expect(stub.tilts).toEqual([['dmu']]))
      await applyPlan()
      expect(stub.server?.setups[0]).toMatchObject({ process: '3+2', direction: side })
    })

    it('asks for a 3+2 setup added along a new direction its direction and its tilt both', async () => {
      readAt(null)
      const drawn = tilting(45)
      // The machine runs 3+2 alone: a setup added on it is 3+2.
      stub.machines = [machine('dmu', 'DMU 50', ['3+2'], 45)]
      await openPage({
        part: {
          ...PART,
          assemblyDefaults: { machineProfileId: 'dmu', toolCrib: [], workholding: null },
        },
        draft: {
          ...drawn,
          setups: drawn.setups.map((setup) => ({ ...setup, machineProfileId: 'dmu' })),
        },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Add setup' }))
      const back = { x: 0, y: -1, z: 0 }
      await clickPart(facePick(5, back))
      fireEvent.click(
        within(screen.getByRole('region', { name: 'Setup 1 details' })).getByRole('button', {
          name: 'Add setup',
        }),
      )
      await waitFor(() => expect(stub.tilts).toEqual([['dmu', 'dmu']]))
      expect(stub.asked).toEqual([back])
    })

    it('asks for a larger tilt than the report was read at, never a smaller', async () => {
      readAt(30)
      await openPage({ draft: tilting(45) })
      openFolder()
      await clickPart(facePick(2, up))
      await waitFor(() => expect(stub.tilts).toEqual([['dmu']]))
    })

    it('reads a report read at a larger tilt as answering: a machine tilting less asks nothing', async () => {
      readAt(90)
      await openPage({ draft: tilting(45) })
      openFolder()
      await clickPart(facePick(2, up))
      expect(stub.tilts).toEqual([])
      expect(card('Folder 1').queryByRole('status')).toBeNull()
    })

    it('offers a tilt feature as any reading, adds it by its faces, names it as its row, and offers it no more', async () => {
      readAt(45)
      await openPage({ draft: tilting(45) })
      openFolder()
      const decides = () =>
        within(planTree())
          .getByRole('button', { name: /^Toolpath Decides, / })
          .getAttribute('aria-label')
      // Face 5, read only from the tilt direction, is Toolpath's to decide until it is pinned.
      const open = decides()
      await clickPart(facePick(5, tilted))
      addListed()
      // Its feature added in the frame.
      fireEvent.click(await within(planTree()).findByRole('radio', { name: 'Make Frame 1 active' }))
      await clickPart(facePick(5, tilted))
      fireEvent.click(footerButton('Confirm'))
      // Confirm closes the frame's card.
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull(),
      )
      openFolder()
      // Read for the tilt already: nothing to ask.
      expect(stub.tilts).toEqual([])
      expect(card('Folder 1').queryByRole('status')).toBeNull()
      // Pinned, as any feature of the setup's own: assigned, so no longer Toolpath's to decide.
      await waitFor(() => expect(decides()).not.toBe(open))
      // A frame of a tilt direction is no direction to analyze: nothing failed, nothing to ask.
      expect(within(planTree()).getByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
      expect(within(planTree()).queryByRole('img', { name: 'Analysis failed' })).toBeNull()
      expect(screen.queryByText('Not analyzed yet')).toBeNull()
      // In a colour of its own, not the grey of a direction still to analyze: none of the part's
      // directions, it takes the first no row has, Folder 1 holding the first.
      const dot = (name: string) =>
        within(planTree())
          .getByRole('button', { name })
          .closest('li')!
          .querySelector<SVGElement>('svg[style]')?.style.color
      expect(dot('Frame 1')).toBe('rgb(0, 0, 2)')
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      expect(card('Frame 1').getByText('Frame · 1 feature')).toBeInTheDocument()
      // Opened, its own line is drawn alone: no arrow, no cap, no other line.
      expect(viewer().ownArrows).toEqual([])
      expect(viewer().tiltReach).toMatchObject({
        frames: [{ direction: tilted, label: '1' }],
        open: 0,
        alone: true,
      })
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Close' }))
      openFolder()
      // Stated, a click on it again shows what was clicked: its feature, its frame alone.
      await clickPart(facePick(5, tilted))
      expect(featureHeading(/^Blind hole$/)).toBeInTheDocument()
      expect(viewer().tiltReach).toMatchObject({
        frames: [{ direction: tilted, label: '1' }],
        open: 0,
        alone: true,
      })
      expect(screen.queryByRole('list', { name: 'Frames to add' })).toBeNull()
      fireEvent.keyDown(window, { key: 'Escape' })
      await applyPlan()
      expect(stub.server?.setups[0]?.features).toEqual([
        {
          custom: { regions: [5], preparationId: 'prep-1', featureType: 'blind_hole' },
          direction: tilted,
        },
      ])
    })
  })

  describe('Adopt of a feature another setup or frame holds', () => {
    // A 3+2 setup's own card has no Adopt (features go in a frame): only frame cases.
    /** Folder 1 3+2 (`tilting`) stating `features`, and Folder 2, 3 axis held +X, stating the slot. */
    const withSideSetup = (features: DraftSetup['features'] = []): PlanDraft => {
      const drawn = tilting(90, features)
      const first = drawn.setups[0]!
      return {
        ...drawn,
        setups: [
          first,
          {
            ...first,
            id: 'f2',
            name: 'Folder 2',
            direction: side,
            process: '3axis' as const,
            features: [{ tag: 'slot' }],
          },
        ],
      }
    }
    const featuresOf = () => stub.server?.setups.map((setup) => [setup.id, setup.features])

    it('keeps a frame’s place and number when its last feature is swapped for another in one Confirm', async () => {
      stub.model = {
        ...MODEL,
        features: [
          ...MODEL.features,
          { tag: 'top5', featureType: 'face', regionIdxs: [5], machiningDirection: up },
        ],
      }
      await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      // Frame 1 (+Z): the pocket staged out, face 5 staged in.
      await clickPart(pick(2))
      await clickPart(pick(5))
      fireEvent.click(footerButton('Confirm'))
      await waitFor(() =>
        expect(within(planTree()).queryByRole('button', { name: 'Expand Frame 1' })).not.toBeNull(),
      )
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 1' }))
      expect(within(planTree()).getByRole('button', { name: 'Take Face out' })).toBeInTheDocument()
      // One undo step: the pocket back in Frame 1.
      fireEvent.click(undoButton())
      expect(
        within(planTree()).getByRole('button', { name: 'Take Pocket out' }),
      ).toBeInTheDocument()
      expectNothingHeld()
      fireEvent.click(redoButton())
      await applyPlan()
      expect(stub.server?.setups[0]?.frames).toEqual([up, side])
      expect(stub.server?.setups[0]?.features).toEqual([
        { tag: 'slot', direction: side },
        { tag: 'top5' },
      ])
    })

    it('moves it into a frame from its setup’s other frame, which goes with its last feature', async () => {
      // Face 4 read from +Z too: the slot's faces, which Frame 2 (+X) holds.
      stub.model = {
        ...MODEL,
        features: [
          ...MODEL.features,
          { tag: 'slotUp', featureType: 'face', regionIdxs: [4], machiningDirection: up },
        ],
      }
      await openPage({ draft: tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }]) })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      await clickPart(pick(4))
      const frameBox = within(card('Frame 1').getByRole('group', { name: 'Adopt' }))
      expect(frameBox.getByText(staged('add', 'Face'))).toBeInTheDocument()
      fireEvent.click(footerButton('Confirm'))
      await waitFor(() =>
        expect(within(planTree()).queryByRole('button', { name: 'Frame 2' })).toBeNull(),
      )
      fireEvent.click(undoButton())
      expectNothingHeld()
      expect(within(planTree()).getByRole('button', { name: 'Frame 2' })).toBeInTheDocument()
      fireEvent.click(redoButton())
      await applyPlan()
      expect(featuresOf()).toEqual([['f1', [{ tag: 'planned' }, { tag: 'slotUp' }]]])
    })

    it('moves it into a frame from another setup, from the frame’s direction', async () => {
      await openPage({
        draft: withSideSetup([{ tag: 'planned' }, { tag: 'c0ffee', direction: side }]),
      })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 2 active' }))
      await clickPart(pick(4))
      const frameBox = within(card('Frame 2').getByRole('group', { name: 'Adopt' }))
      expect(frameBox.getByText(staged('add', 'Open pocket'))).toBeInTheDocument()
      fireEvent.click(footerButton('Confirm'))
      await applyPlan()
      expect(featuresOf()).toEqual([
        [
          'f1',
          [
            { tag: 'planned' },
            { tag: 'c0ffee', direction: side },
            { tag: 'slot', direction: side },
          ],
        ],
        ['f2', []],
      ])
    })

    it('still stages nothing the frame can’t cut from its direction', async () => {
      await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]) })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      // The pocket, read from +Z alone: its setup reaches it, this frame does not.
      await clickPart(pick(2))
      expect(screen.getByText('Not accessible from this direction.')).toBeInTheDocument()
      expect(
        within(card('Frame 1').getByRole('group', { name: 'Adopt' })).getByText(
          'No features selected yet.',
        ),
      ).toBeInTheDocument()
    })

    it('stages nothing no tool cuts in a frame, and says so', async () => {
      stub.sheets = { c0ffee: { unplannable: true } } as unknown as FeatureSheets
      await openPage({ draft: tilting(90, [{ tag: 'planned' }]) })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      // The pocket, read from +Z, the frame's way: no tool cuts it.
      await clickPart(pick(2))
      const adopt = within(card('Frame 1').getByRole('group', { name: 'Adopt' }))
      expect(
        adopt.getByText('No tool can cut that feature, so a pin machines nothing.'),
      ).toBeInTheDocument()
      expect(adopt.getByText('No features selected yet.')).toBeInTheDocument()
    })
  })

  describe('a frame’s card', () => {
    /** Face 5, otherwise in no feature, read as a wall from +X: a feature the +X frame can take. */
    const readFiveFromSide = () => {
      stub.model = {
        ...MODEL,
        features: [
          ...MODEL.features,
          { tag: 'rim', featureType: 'wall', regionIdxs: [5], machiningDirection: side },
        ],
      }
    }
    const openFrame = () =>
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
    const adoptBox = () => within(card('Frame 1').getByRole('group', { name: 'Adopt' }))

    it('shows Adopt and Create/Edit as it opens, only what is staged in the Adopt box, and adopts from its direction', async () => {
      readFiveFromSide()
      await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]) })
      openFrame()
      // As a 3 axis setup's card: Selection Mode and its box at once, no checklist to open.
      expect(card('Frame 1').queryByRole('button', { name: 'Add features' })).toBeNull()
      expect(card('Frame 1').getByRole('button', { name: 'Create/Edit' })).toBeInTheDocument()
      // Its feature adopted already is its row in the tree, not listed in the box.
      expect(adoptBox().queryByRole('list', { name: 'Features' })).toBeNull()
      expect(adoptBox().queryByText('Open pocket')).toBeNull()
      expect(adoptBox().getByText('No features selected yet.')).toBeInTheDocument()
      expect(card('Frame 1').queryByRole('checkbox')).toBeNull()
      // A click on the part stages the feature read from +X.
      await clickPart(pick(5))
      expect(adoptBox().getByText(staged('add', 'Wall'))).toBeInTheDocument()
      fireEvent.click(footerButton('Confirm'))
      // Confirm closes the frame's card.
      expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull()
      await applyPlan()
      expect(stub.server?.setups[0]?.features).toEqual([
        { tag: 'slot', direction: side },
        { tag: 'rim', direction: side },
      ])
    })

    it('takes a feature out by its ✕ on its row in the tree', async () => {
      await openPage({ draft: tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }]) })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 2 active' }))
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Take Open pocket out' }))
      await applyPlan()
      expect(stub.server?.setups[0]?.features).toEqual([{ tag: 'planned' }])
    })

    it('makes a feature of faces picked in Create/Edit from its direction, not its setup’s', async () => {
      readFiveFromSide()
      await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]) })
      openFrame()
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Create/Edit' }))
      await clickPart(pick(5))
      fireEvent.click(footerButton('Create feature'))
      // Create feature closes the frame's card.
      expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull()
      await applyPlan()
      expect(stub.server?.setups[0]?.features).toContainEqual({
        custom: { regions: [5], preparationId: 'prep-1' },
        direction: side,
      })
    })

    it('edits one of its setup’s own features in Create/Edit, the feature keeping its direction', async () => {
      readFiveFromSide()
      await openPage({
        draft: tilting(90, [
          { custom: { regions: [4], preparationId: 'prep-1' }, direction: side },
        ]),
      })
      openFrame()
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Create/Edit' }))
      // A click on the feature with nothing selected opens it, as on a 3 axis setup's card.
      await clickPart(pick(4))
      expect(
        within(screen.getByRole('group', { name: 'Editing' })).getByText(/^Editing /),
      ).toBeInTheDocument()
      await clickPart(pick(5))
      fireEvent.click(footerButton('Save'))
      // Save closes the frame's card.
      expect(screen.queryByRole('region', { name: 'Frame 1 details' })).toBeNull()
      await applyPlan()
      expect(stub.server?.setups[0]?.features).toEqual([
        { custom: { regions: [4, 5], preparationId: 'prep-1' }, direction: side },
      ])
    })

    it('greys what its direction alone can’t reach, as its clicks read it', async () => {
      readFiveFromSide()
      await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]) })
      openFrame()
      // The pocket's face, read from +Z alone: its setup reaches it, the frame does not.
      expect(paintOf(2)).toEqual({ region: 2, color: OTHER_FOLDER_COLOR, weight: 0.75 })
      expect(paintOf(5)?.color).not.toBe(OTHER_FOLDER_COLOR)
    })

    it('offers no tools on a plan that can’t change', async () => {
      await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]), locked: true })
      openFrame()
      expect(card('Frame 1').queryByRole('button', { name: 'Create/Edit' })).toBeNull()
      expect(within(planTree()).queryByRole('button', { name: /^Take .* out$/ })).toBeNull()
    })
  })

  describe('an empty frame', () => {
    const treeButton = (name: string) =>
      within(planTree())
        .queryAllByRole('button', { name })
        .find((each) => each.hasAttribute('data-tree-row'))
    const addFrameAt = async (region: number, direction: { x: number; y: number; z: number }) => {
      fireEvent.click(screen.getByRole('button', { name: 'Add frame' }))
      await clickPart(facePick(region, direction))
    }
    /**
     * Set direction, a frame's Z axis picked again: unlike every other Confirm, the card stays open
     * on `name`, the frame turned, the picking over (D-87).
     */
    const setDirectionStaysOpen = (name: string) => {
      fireEvent.click(footerButton('Set direction'))
      expect(screen.getByRole('region', { name: `${name} details` })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Set direction' })).toBeNull()
      expect(
        within(planTree()).getByRole<HTMLInputElement>('radio', { name: `Make ${name} active` })
          .checked,
      ).toBe(true)
    }

    it('is added from the tree on a 3+2 setup or its frame, at the face picked, and opens empty', async () => {
      await openPage({ draft: tilting(90) })
      // Not with nothing open, nor on a 3 axis setup.
      expect(screen.queryByRole('button', { name: 'Add frame' })).toBeNull()
      openFolder()
      // Not picked on: shown only while the toolbar's Arrows is on.
      expect(viewer().tiltReach?.picking).toBe(false)
      await addFrameAt(5, side)
      // While picked, drawn as if added: the reach stays, cap and machine Z's line with it, the
      // face's frame numbered on it; no arrow. Picked on: drawn with Arrows off too.
      expect(viewer().tiltReach).toMatchObject({
        frames: [{ direction: side, label: '1' }],
        alone: false,
        picking: true,
      })
      expect(viewer().ownArrows).toEqual([])
      expect(viewer().arrows ?? []).toEqual([])
      fireEvent.click(footerButton('Add frame'))
      const frame = card('Frame 1')
      expect(frame.getByText('Frame · no features')).toBeInTheDocument()
      expect(frame.getByText('+X')).toBeInTheDocument()
      expect(frame.getByRole('button', { name: 'Pick on part' })).toBeInTheDocument()
      expect(frame.getByRole('button', { name: 'Create/Edit' })).toBeInTheDocument()
      // Offered on its frame too.
      expect(screen.getByRole('button', { name: 'Add frame' })).toBeInTheDocument()
      // Picked no more: Arrows governs the reach again.
      expect(viewer().tiltReach?.picking).toBe(false)
      // Its row says it holds nothing; its marker is drawn with the setup's reach, both in +X's
      // colour.
      const row = treeButton('Frame 1')!.closest('[data-folder-row]')!
      expect(row).toHaveTextContent('No features')
      expect(treeGlyphColor('Frame 1')).toBe('rgb(0, 0, 2)')
      expect(viewer().tiltReach?.frames).toEqual([{ direction: side, label: '1', color: 2 }])
      // An edit of no tilt: nothing asked.
      expect(stub.tilts).toEqual([])
      await applyPlan()
      expect(stub.server?.setups[0]).toMatchObject({ features: [], frames: [side] })
    })

    it('opens the frame added on its card, not under a feature selected before', async () => {
      await openPage({ draft: tilting(90, [{ tag: 'c0ffee', direction: up }]) })
      openFolder()
      // A frame's feature, selected from its row: its box in the card's place.
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 1' }))
      fireEvent.click(treeButton('Pocket')!)
      expect(screen.getByRole('region', { name: 'Feature' })).toBeInTheDocument()
      await addFrameAt(5, side)
      fireEvent.click(footerButton('Add frame'))
      expect(card('Frame 2').getByText('Frame · no features')).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    })

    it('opens the frame the setup has at the direction picked rather than adding another', async () => {
      await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]) })
      openFolder()
      await addFrameAt(5, side)
      expect(screen.getByText('Frame 1 already faces this way.')).toBeInTheDocument()
      expect(footerButton('Add frame')).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Open Frame 1' }))
      expect(card('Frame 1').getByText('Frame · 1 feature')).toBeInTheDocument()
    })

    it('says a frame beyond the tilt is out of reach, adding nothing', async () => {
      await openPage({ draft: tilting(45) })
      openFolder()
      await addFrameAt(5, side)
      fireEvent.click(footerButton('Add frame'))
      expect(
        await screen.findByText(
          'Folder 1 can’t reach 90° toward +X: its machine tilts at most 45°.',
        ),
      ).toBeInTheDocument()
      expect(treeButton('Frame 1')).toBeUndefined()
    })

    it('turns while empty by Pick on part, and is deleted from the tree', async () => {
      const back = { x: 0, y: -1, z: 0 }
      stub.model = { ...MODEL, candidateDirections: [up, side, back] }
      await openPage({
        draft: { ...tilting(90), setups: [{ ...tilting(90).setups[0]!, frames: [side] }] },
      })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Pick on part' }))
      // Picked on before a face is: the reach, machine Z's line with it, with Arrows off too.
      expect(viewer().tiltReach).toMatchObject({ direction: up, picking: true })
      await clickPart(facePick(5, back))
      // The frame turned is drawn where picked, in its own place and number.
      expect(viewer().tiltReach?.frames).toMatchObject([{ direction: back, label: '1' }])
      setDirectionStaysOpen('Frame 1')
      expect(card('Frame 1').getByText('−Y')).toBeInTheDocument()
      expect(
        card('Frame 1').getByRole('group', { name: 'Tool orientation' }).dataset['clickTarget'],
      ).toBe('idle')
      expect(
        card('Frame 1').getByRole('group', { name: 'Selection Mode' }).dataset['clickTarget'],
      ).toBe('live')
      fireEvent.click(within(planTree()).getByRole('button', { name: 'Actions for Frame 1' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete frame' }))
      await waitFor(() => expect(treeButton('Frame 1')).toBeUndefined())
      await applyPlan()
      expect(stub.server?.setups[0]?.frames).toEqual([])
    })

    it('keeps its place as it turns, the first of two, the second not opened for it', async () => {
      const back = { x: 0, y: -1, z: 0 }
      stub.model = { ...MODEL, candidateDirections: [up, side, back] }
      await openPage({
        draft: { ...tilting(90), setups: [{ ...tilting(90).setups[0]!, frames: [side, up] }] },
      })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Pick on part' }))
      await clickPart(facePick(5, back))
      setDirectionStaysOpen('Frame 1')
      // Still Frame 1, facing the way picked, and no other opened (D-91).
      expect(screen.queryByRole('region', { name: 'Frame 2 details' })).toBeNull()
      expect(card('Frame 1').getByText('−Y')).toBeInTheDocument()
      expect(
        within(planTree()).getByRole<HTMLInputElement>('radio', { name: 'Make Frame 1 active' })
          .checked,
      ).toBe(true)
    })

    it('ends picking quietly when the direction it has already is picked again (D-91)', async () => {
      const back = { x: 0, y: -1, z: 0 }
      stub.model = { ...MODEL, candidateDirections: [up, side, back] }
      await openPage({
        draft: { ...tilting(90), setups: [{ ...tilting(90).setups[0]!, frames: [side] }] },
      })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Pick on part' }))
      await clickPart(facePick(5, side))
      fireEvent.click(footerButton('Set direction'))
      // Nothing to change: the card stays open, its own way as it was, nothing edited.
      expect(undoButton()).toBeDisabled()
      expect(
        card('Frame 1').getByRole('group', { name: 'Tool orientation' }).dataset['clickTarget'],
      ).toBe('idle')
      expect(card('Frame 1').getByText('+X')).toBeInTheDocument()
    })

    it('keeps the part held as its 3+2 setup is as a frame turns, its card open (D-87)', async () => {
      const back = { x: 0, y: -1, z: 0 }
      stub.model = { ...MODEL, candidateDirections: [up, side, back] }
      const drawn = tilting(90)
      const held = drawn.setups[0]!
      // A 3 axis setup facing +X first: the way the part faces where nothing is held.
      await openPage({
        draft: {
          ...drawn,
          setups: [
            { ...held, id: 'f0', name: 'Folder 0', process: '3axis', direction: side },
            { ...held, frames: [side] },
          ],
        },
      })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      expect(viewer().viewDirection).toEqual(up)
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Pick on part' }))
      await clickPart(facePick(5, back))
      setDirectionStaysOpen('Frame 1')
      expect(viewer().viewDirection).toEqual(up)
    })

    it('keeps the colour picked for it as it turns, its pick moved to its new id', async () => {
      const back = { x: 0, y: -1, z: 0 }
      stub.model = { ...MODEL, candidateDirections: [up, side, back] }
      stub.rowColors = [{ row: frameIdOf('f1', side), color: 9 }]
      await openPage({
        part: { ...PART, rowColors: stub.rowColors },
        draft: { ...tilting(90), setups: [{ ...tilting(90).setups[0]!, frames: [side] }] },
      })
      expect(treeGlyphColor('Frame 1')).toBe('rgb(0, 0, 9)')
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Pick on part' }))
      await clickPart(facePick(5, back))
      setDirectionStaysOpen('Frame 1')
      expect(card('Frame 1').getByText('−Y')).toBeInTheDocument()
      expect(treeGlyphColor('Frame 1')).toBe('rgb(0, 0, 9)')
      // One write: the new id takes it, the old cleared.
      await waitFor(() =>
        expect(stub.rowColorSaves).toEqual([
          { row: frameIdOf('f1', back), color: 9, from: frameIdOf('f1', side) },
        ]),
      )
      expect(stub.rowColors).toEqual([{ row: frameIdOf('f1', back), color: 9 }])
      // Undone, it turns back with its colour; redone, again.
      fireEvent.click(undoButton())
      await waitFor(() =>
        expect(stub.rowColors).toEqual([{ row: frameIdOf('f1', side), color: 9 }]),
      )
      expect(treeGlyphColor('Frame 1')).toBe('rgb(0, 0, 9)')
      fireEvent.click(redoButton())
      await waitFor(() =>
        expect(stub.rowColors).toEqual([{ row: frameIdOf('f1', back), color: 9 }]),
      )
      expect(treeGlyphColor('Frame 1')).toBe('rgb(0, 0, 9)')
    })

    it('shows a turned frame’s picked colour in its box before and after Confirm', async () => {
      const back = { x: 0, y: -1, z: 0 }
      stub.model = { ...MODEL, candidateDirections: [up, side, back] }
      // Frame 2, empty, along +X, picked 14.
      stub.rowColors = [{ row: frameIdOf('f1', side), color: 14 }]
      const drawn = tilting(90, [{ tag: 'c0ffee' }])
      await openPage({
        part: { ...PART, rowColors: stub.rowColors },
        draft: { ...drawn, setups: [{ ...drawn.setups[0]!, frames: [up, side] }] },
      })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 2 active' }))
      fireEvent.click(card('Frame 2').getByRole('button', { name: 'Pick on part' }))
      await clickPart(facePick(5, back))
      const header = () =>
        screen
          .getByRole('region', { name: 'Frame 2 details' })
          .querySelector<SVGElement>('header svg[style]')?.style.color
      expect(header()).toBe('rgb(0, 0, 14)')
      setDirectionStaysOpen('Frame 2')
      expect(card('Frame 2').getByText('−Y')).toBeInTheDocument()
      expect(header()).toBe('rgb(0, 0, 14)')
    })

    it('gives a frame turned to face its setup’s way its pick for the setup, where the setup has none', async () => {
      const back = { x: 0, y: -1, z: 0 }
      stub.model = { ...MODEL, candidateDirections: [up, side, back] }
      stub.rowColors = [{ row: frameIdOf('f1', side), color: 9 }]
      const held = { ...tilting(90).setups[0]!, frames: [side] }
      await openPage({
        part: { ...PART, rowColors: stub.rowColors },
        draft: { ...tilting(90), setups: [held] },
      })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      fireEvent.click(card('Frame 1').getByRole('button', { name: 'Pick on part' }))
      await clickPart(facePick(2, up))
      fireEvent.click(footerButton('Set direction'))
      await waitFor(() =>
        expect(stub.rowColorSaves).toEqual([{ row: 'f1', color: 9, from: frameIdOf('f1', side) }]),
      )
      expect(treeGlyphColor('Folder 1')).toBe('rgb(0, 0, 9)')
    })

    it('is not offered on a 3 axis setup', async () => {
      await openPage()
      openFolder()
      expect(screen.queryByRole('button', { name: 'Add frame' })).toBeNull()
    })

    it('offers no Pick on part once it holds a feature', async () => {
      await openPage({ draft: tilting(90, [{ tag: 'slot', direction: side }]) })
      fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 1 active' }))
      expect(card('Frame 1').queryByRole('button', { name: 'Pick on part' })).toBeNull()
    })

    it('is never shown in Review Plan, the frames there named as in Plan Part', async () => {
      const drawn = tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }])
      await openPage({
        stage: 'review',
        draft: {
          ...drawn,
          setups: [{ ...drawn.setups[0]!, frames: [up, side, { x: 0, y: -1, z: 0 }] }],
        },
        plan: planOf([
          {
            idx: 0,
            direction: up,
            statedSetup: 0,
            unmachined: [],
            actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'slot'] }],
          },
        ]),
        count: 2,
      })
      const results = within(resultsTree()!)
      expect(results.getByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
      expect(results.getByRole('button', { name: 'Frame 2' })).toBeInTheDocument()
      expect(results.queryByRole('button', { name: 'Frame 3' })).toBeNull()
    })
  })

  describe('a setup dropped on a 3+2 setup’s row', () => {
    /**
     * Folder 1, 3+2 on the DMU tilting `tilt` stating `own`; Folder 2, 3 axis held +X stating
     * `features`.
     */
    const withSide = (
      tilt: number,
      features: Array<string> = ['slot'],
      own: DraftSetup['features'] = [],
    ): PlanDraft => {
      const drawn = tilting(tilt, own)
      const other = planOfFolders([
        { id: 'f2', name: 'Folder 2', direction: side, features, groups: [] },
      ]).setups[0]!
      return { ...drawn, setups: [...drawn.setups, other] }
    }
    const treeRow = (name: string) =>
      within(planTree())
        .getAllByRole('button', { name })
        .find((each) => each.hasAttribute('data-tree-row'))!
    const dropOnFolder1 = async () => {
      const layout = layOutRows({ f1: 0, f2: 100 }, 'f2')
      try {
        await dragTo(treeRow('Folder 2'), 115, { y: 15 })
      } finally {
        layout.mockRestore()
      }
    }
    /** Folder 1's row while Folder 2 is held over it, not let go; then let go. */
    const hoverFolder1 = async () => {
      const layout = layOutRows({ f1: 0, f2: 100 }, 'f2')
      try {
        await act(async () => {
          fireEvent.mouseDown(treeRow('Folder 2'), { button: 0, clientX: 10, clientY: 115 })
        })
        await act(async () => {
          fireEvent.mouseMove(document, { clientX: 10, clientY: 123 })
        })
        await act(async () => {
          fireEvent.mouseMove(document, { clientX: 10, clientY: 15 })
        })
        return planTree().querySelector<HTMLElement>('[data-folder-row="f1"]')!.textContent
      } finally {
        await act(async () => {
          fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' })
        })
        await act(async () => {
          fireEvent.mouseUp(document, { clientX: 10, clientY: 15 })
        })
        await waitOutClickBlock()
        layout.mockRestore()
      }
    }

    it('says on the row what the drop adds: a new frame, or the frame it joins', async () => {
      const { unmount } = await openPage({ draft: withSide(90) })
      expect(await hoverFolder1()).toContain('Add as Frame 1')
      unmount()
      // Folder 1 cuts from +X already: Folder 2's feature joins that frame.
      await openPage({ draft: withSide(90, ['c0ffee'], [{ tag: 'slot', direction: side }]) })
      expect(await hoverFolder1()).toContain('Add to Frame 1')
    })

    it('leaves the setup dropped on out of the rows picked with the one carried', async () => {
      await openPage({ draft: withSide(90) })
      fireEvent.click(treeRow('Folder 1'), { metaKey: true })
      fireEvent.click(treeRow('Folder 2'), { metaKey: true })
      await dropOnFolder1()
      await applyPlan()
      expect(stub.server?.setups.map((setup) => setup.id)).toEqual(['f1'])
      expect(stub.server?.setups[0]?.features).toEqual([{ tag: 'slot', direction: side }])
    })

    it('refuses a setup stating nothing, which nothing would be added from', async () => {
      await openPage({ draft: withSide(90, []) })
      await dropOnFolder1()
      expect(await screen.findByText('Folder 2 has no features to add.')).toBeInTheDocument()
      expect(treeRow('Folder 2')).toBeInTheDocument()
      expectNothingHeld()
    })

    it('makes it a frame of that setup, its features keeping their directions', async () => {
      await openPage({ draft: withSide(90) })
      await dropOnFolder1()
      expect(within(planTree()).queryByRole('button', { name: 'Folder 2' })).toBeNull()
      expect(within(planTree()).getByRole('button', { name: 'Frame 1' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Folder 1 details' })).toBeInTheDocument()
      await applyPlan()
      expect(stub.server?.setups.map((setup) => setup.id)).toEqual(['f1'])
      expect(stub.server?.setups[0]?.features).toEqual([{ tag: 'slot', direction: side }])
    })

    it('refuses one beyond the setup’s tilt, saying why, and changes nothing', async () => {
      await openPage({ draft: withSide(45) })
      await dropOnFolder1()
      expect(
        await screen.findByText(
          'Folder 1 can’t reach 90° toward +X: its machine tilts at most 45°.',
        ),
      ).toBeInTheDocument()
      expect(within(planTree()).getByRole('button', { name: 'Folder 2' })).toBeInTheDocument()
      expectNothingHeld()
    })
  })

  it('draws its arrow with nothing open while there is no view to choose: no frame yet', async () => {
    await openPage({ draft: tilting(90), paintDefaults: true })
    expect(viewShown()).toBeNull()
    expect(viewer().arrows).toEqual([0])
  })

  it('draws a 3 axis setup’s arrow, and no reach', async () => {
    await openPage()
    openFolder()
    expect(viewer().tiltReach ?? null).toBeNull()
    expect(viewer().arrows).toEqual([0])
  })

  it('draws one arrow for a 3+2 setup, the way it is held; a frame pointed at draws its setup’s reach, its line standing out, no arrow bouncing', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, candidateDirections: [up, side, down] }
    // Folder 1, 3+2 held +Z: the face from +Z (Frame 1), the slot from +X (Frame 2); Folder 2, 3 axis from −Y.
    const drawn = tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }])
    const other = planOfFolders([
      { id: 'f2', name: 'Folder 2', direction: down, features: [], groups: [] },
    ]).setups[0]!
    await openPage({ draft: { ...drawn, setups: [...drawn.setups, other] } })
    expect(viewer().arrows).toEqual([0, 2])
    const frame = within(planTree())
      .getByRole('radio', { name: 'Make Frame 2 active' })
      .closest<HTMLElement>('[data-folder-row]')!
    expect(viewer().tiltReach ?? null).toBeNull()
    fireEvent.pointerEnter(frame)
    // Nothing open: its setup's reach, Frame 2's line standing out; no 3D arrow of its +X: the
    // frame's line on the dome, not an arrow.
    expect(viewer().bouncingArrow).toBeNull()
    expect(viewer().arrows).toEqual([0, 2])
    expect(viewer().tiltReach).toMatchObject({ direction: up, open: 1, alone: false })
    expect(viewer().tiltReach?.frames.map(({ direction }) => direction)).toEqual([up, side])
    fireEvent.pointerLeave(frame)
    expect(viewer().tiltReach ?? null).toBeNull()
    expect(viewer().bouncingArrow).toBeNull()
  })

  it('bounces no arrow while a 3+2 setup or its frame is open, its reach drawn', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, candidateDirections: [up, side, down] }
    const drawn = tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }])
    const other = planOfFolders([
      { id: 'f2', name: 'Folder 2', direction: down, features: [], groups: [] },
    ]).setups[0]!
    await openPage({ draft: { ...drawn, setups: [...drawn.setups, other] } })
    const rowOf = (name: string) =>
      within(planTree())
        .getByRole('radio', { name: `Make ${name} active` })
        .closest<HTMLElement>('[data-folder-row]')!
    for (const opened of ['Folder 1', 'Frame 2']) {
      fireEvent.click(within(planTree()).getByRole('radio', { name: `Make ${opened} active` }))
      expect(viewer().tiltReach).not.toBeNull()
      for (const hovered of ['Frame 1', 'Folder 2']) {
        fireEvent.pointerEnter(rowOf(hovered))
        expect(viewer().bouncingArrow).toBeNull()
        fireEvent.pointerLeave(rowOf(hovered))
      }
    }
    // A 3 axis setup open: the 3+2 setup's row bounces its machine Z; its frame's draws its reach.
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 2 active' }))
    fireEvent.pointerEnter(rowOf('Folder 1'))
    expect(viewer().bouncingArrow).toBe(0)
    fireEvent.pointerLeave(rowOf('Folder 1'))
    fireEvent.pointerEnter(rowOf('Frame 1'))
    expect(viewer().bouncingArrow).toBeNull()
    expect(viewer().tiltReach).toMatchObject({ open: 0, alone: false })
  })

  it('draws the whole reach for a frame pointed at that the reach drawn alone does not show, it standing out, no arrow', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }]) })
    const rowOf = (name: string) =>
      within(planTree())
        .getByRole('radio', { name: `Make ${name} active` })
        .closest<HTMLElement>('[data-folder-row]')!
    // Frame 2 open: its line alone.
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 2 active' }))
    expect(viewer().tiltReach).toMatchObject({ frames: [{ direction: side }], alone: true })
    // Frame 1 pointed at: the whole reach while it is, Frame 1 standing out.
    fireEvent.pointerEnter(rowOf('Frame 1'))
    expect(viewer().bouncingArrow).toBeNull()
    expect(viewer().tiltReach).toMatchObject({ open: 0, alone: false })
    expect(viewer().tiltReach?.frames.map(({ direction }) => direction)).toEqual([up, side])
    fireEvent.pointerLeave(rowOf('Frame 1'))
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: side, label: '2' }],
      open: 0,
      alone: true,
    })
  })

  it('draws another 3+2 setup’s reach for its frame pointed at, that frame standing out, not the open setup’s frame facing the same way', async () => {
    const drawn = tilting(90, [{ tag: 'c0ffee' }])
    const [first] = drawn.setups
    // Folder 2, 3+2 held +X: Frame 1 its own +X (the slot), Frame 2 from +Z (the face).
    const second = {
      ...first!,
      id: 'f2',
      name: 'Folder 2',
      direction: side,
      features: [{ tag: 'planned', direction: up }, { tag: 'slot' }],
    }
    await openPage({ draft: { ...drawn, setups: [first!, second] } })
    openFolder()
    // Folder 1's Frame 1 (+Z) shown from its card.
    fireEvent.click(
      within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' })).getByRole(
        'button',
        { name: 'Show Frame 1 on the part' },
      ),
    )
    expect(viewer().tiltReach).toMatchObject({ direction: up, open: 0 })
    // The tree lists Folder 1, its Frame 1, then Folder 2 and its Frames 1 and 2.
    const folder2Frame = (name: string) =>
      within(planTree())
        .getAllByRole('radio', { name: `Make ${name} active` })
        .at(-1)!
        .closest<HTMLElement>('[data-folder-row]')!
    /** The way of the frame standing out on the reach drawn. */
    const standingOut = () => {
      const reach = viewer().tiltReach!
      return reach.frames[reach.open!]?.direction
    }
    // Folder 2's +Z frame pointed at: Folder 2's reach, held +X, not Folder 1's +Z frame.
    fireEvent.pointerEnter(folder2Frame('Frame 2'))
    expect(viewer().tiltReach).toMatchObject({ direction: side, alone: false })
    expect(standingOut()).toEqual(up)
    fireEvent.pointerLeave(folder2Frame('Frame 2'))
    // Its +X frame: that one stands out, not the +Z one Folder 1's card shows.
    fireEvent.pointerEnter(folder2Frame('Frame 1'))
    expect(viewer().tiltReach).toMatchObject({ direction: side, alone: false })
    expect(standingOut()).toEqual(side)
    expect(viewer().bouncingArrow).toBeNull()
    fireEvent.pointerLeave(folder2Frame('Frame 1'))
    // Off it: Folder 1's reach, its Frame 1 shown.
    expect(viewer().tiltReach).toMatchObject({ direction: up, open: 0 })
  })

  it('draws its machine Z and its frames as lines on its reach, no arrow; a feature selected in a frame, or a frame open, its own line alone', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
    expect(viewer().tiltReach?.frames).toHaveLength(2)
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toEqual([])
    // The open pocket selected, from +X (Frame 2): its frame's line alone, as if Frame 2 were open,
    // as a feature selected shows only its own way; no arrow.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 2' }))
    const slotRow = () =>
      within(planTree())
        .getAllByRole('button', { name: 'Open pocket' })
        .find((each) => each.hasAttribute('data-tree-row'))!
    fireEvent.click(slotRow())
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toEqual([])
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: side, label: '2' }],
      open: 0,
      alone: true,
    })
    // Nothing selected: the setup's whole reach again.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(viewer().selection).toBeUndefined()
    expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
    expect(viewer().tiltReach?.frames).toHaveLength(2)
    expect(viewer().arrows).toEqual([])
    // The pocket selected, from +Z: Frame 1, the frame facing the way the setup is held, alone too,
    // its line with no machine Z beside it.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 1' }))
    fireEvent.click(
      within(planTree())
        .getAllByRole('button', { name: 'Pocket' })
        .find((each) => each.hasAttribute('data-tree-row'))!,
    )
    expect(viewer().tiltReach).toMatchObject({
      direction: up,
      frames: [{ direction: up, label: '1' }],
      open: 0,
      alone: true,
    })
    expect(viewer().arrows).toEqual([])
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
    // A frame open: its own line alone, no arrow, no cap, no machine Z, no other frame.
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Frame 2 active' }))
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toEqual([])
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: side, label: '2' }],
      open: 0,
      alone: true,
    })
    // Back to the setup: the cap, machine Z and every frame again.
    fireEvent.click(within(planTree()).getByRole('radio', { name: 'Make Folder 1 active' }))
    expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
    expect(viewer().tiltReach?.frames).toHaveLength(2)
    expect(viewer().arrows).toEqual([])
  })

  it('shows what was clicked last: a feature clicked after Show Frame N draws its own frame alone; back on the card, Frame N stands out on the whole reach', async () => {
    await openPage({ draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]) })
    openFolder()
    const show = (name: string) =>
      fireEvent.click(
        within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' })).getByRole(
          'button',
          { name: `Show ${name} on the part` },
        ),
      )
    // Frame 1 shown from the card: the whole reach, Frame 1 standing out.
    show('Frame 1')
    expect(viewer().tiltReach).toMatchObject({ open: 0, alone: false })
    // Then the open pocket, under Frame 2, clicked in the tree: Frame 2's line alone.
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 2' }))
    fireEvent.click(
      within(planTree())
        .getAllByRole('button', { name: 'Open pocket' })
        .find((each) => each.hasAttribute('data-tree-row'))!,
    )
    expect(featureHeading(/^Open pocket$/)).toBeInTheDocument()
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: side, label: '2' }],
      open: 0,
      alone: true,
    })
    // Back on the card, Frame 1 still shown: the whole reach, Frame 1 standing out.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Feature' })).toBeNull()
    expect(viewer().tiltReach).toMatchObject({ open: 0, alone: false })
    expect(viewer().tiltReach?.frames.map(({ direction }) => direction)).toEqual([up, side])
  })

  it('draws the frame of a hole group’s hole selected alone, found by the way it is cut', async () => {
    stub.model = HOLE_MODEL
    stub.sheets = HOLE_SHEETS
    // Frame 1 from +Z, the setup's own way: the holes; Frame 2 from +X: the slot.
    await openPage({
      mountAt: 'setup',
      draft: tilting(90, [{ tag: 'h1' }, { tag: 'h2' }, { tag: 'slot', direction: side }]),
    })
    openFolder()
    expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 1' }))
    fireEvent.click(
      await within(planTree()).findByRole('button', { name: '2× Blind hole Ø5 mm ↧8 mm' }),
    )
    expect(featureHeading(/^2× Blind hole Ø5 mm ↧8 mm$/)).toBeInTheDocument()
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: up, label: '1' }],
      open: 0,
      alone: true,
    })
  })

  it('draws the frame of a feature of the setup’s own selected alone, found by the way it is cut', async () => {
    // Frame 1 from +Z: the pocket; Frame 2 from +X: face 5 as a feature of the setup's own.
    await openPage({
      draft: tilting(90, [
        { tag: 'c0ffee' },
        { custom: { regions: [5], preparationId: 'prep-1' }, direction: side },
      ]),
    })
    openFolder()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Frame 2' }))
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Custom feature' }))
    expect(featureHeading(/^Custom feature$/)).toBeInTheDocument()
    expect(viewer().tiltReach).toMatchObject({
      frames: [{ direction: side, label: '2' }],
      open: 0,
      alone: true,
    })
  })

  it('draws the whole reach for a feature selected that the 3+2 setup open doesn’t hold, though a frame of it faces its way', async () => {
    stub.model = HOLE_MODEL
    stub.sheets = HOLE_SHEETS
    // Frame 1 from +Z, the pocket; the holes, from +Z too, left to Toolpath.
    await openPage({
      mountAt: 'setup',
      draft: tilting(90, [{ tag: 'c0ffee' }, { tag: 'slot', direction: side }]),
    })
    openFolder()
    fireEvent.click(within(planTree()).getByRole('button', { name: 'Expand Toolpath Decides' }))
    fireEvent.click(
      await within(planTree()).findByRole('button', { name: '2× Blind hole Ø5 mm ↧8 mm' }),
    )
    expect(featureHeading(/^2× Blind hole Ø5 mm ↧8 mm$/)).toBeInTheDocument()
    // The setup stays open, its whole reach drawn: the holes are cut in none of its frames.
    expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
    expect(viewer().tiltReach?.frames.map(({ direction }) => direction)).toEqual([up, side])
  })

  it('makes a frame’s line stand out while its row in the tree is pointed at, the setup open', async () => {
    const down = { x: 0, y: -1, z: 0 }
    stub.model = { ...MODEL, candidateDirections: [up, side, down] }
    const drawn = tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }])
    const other = planOfFolders([
      { id: 'f2', name: 'Folder 2', direction: down, features: [], groups: [] },
    ]).setups[0]!
    await openPage({ draft: { ...drawn, setups: [...drawn.setups, other] } })
    const rowOf = (name: string) =>
      within(planTree())
        .getByRole('radio', { name: `Make ${name} active` })
        .closest<HTMLElement>('[data-folder-row]')!
    openFolder()
    expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
    fireEvent.pointerEnter(rowOf('Frame 2'))
    expect(viewer().tiltReach).toMatchObject({ open: 1, alone: false })
    expect(viewer().tiltReach?.frames).toHaveLength(2)
    expect(viewer().bouncingArrow).toBeNull()
    fireEvent.pointerLeave(rowOf('Frame 2'))
    expect(viewer().tiltReach?.open).toBeNull()
    // Pointed at over the frame shown from the card, it stands out while it is; then the shown again.
    fireEvent.click(
      within(card('Folder 1').getByRole('list', { name: 'Frames in this setup' })).getByRole(
        'button',
        { name: 'Show Frame 1 on the part' },
      ),
    )
    expect(viewer().tiltReach?.open).toBe(0)
    fireEvent.pointerEnter(rowOf('Frame 2'))
    expect(viewer().tiltReach?.open).toBe(1)
    fireEvent.pointerLeave(rowOf('Frame 2'))
    expect(viewer().tiltReach?.open).toBe(0)
    // Another setup's row, or the setup's own: no frame's line.
    fireEvent.pointerEnter(rowOf('Folder 2'))
    expect(viewer().tiltReach?.open).toBe(0)
    fireEvent.pointerLeave(rowOf('Folder 2'))
    fireEvent.pointerEnter(rowOf('Folder 1'))
    expect(viewer().tiltReach?.open).toBe(0)
    fireEvent.pointerLeave(rowOf('Folder 1'))
    // While a Z axis is picked on the reach, as no arrow bounces then, no line stands out for it.
    fireEvent.click(screen.getByRole('button', { name: 'Add frame' }))
    expect(viewer().tiltReach).toMatchObject({ picking: true, open: null })
    fireEvent.pointerEnter(rowOf('Frame 2'))
    expect(viewer().tiltReach).toMatchObject({ picking: true, open: null })
  })

  it('draws machine Z’s line for a 3+2 setup open with no frames, no arrow', async () => {
    await openPage({ draft: tilting(90) })
    openFolder()
    expect(viewer().tiltReach).toMatchObject({ direction: up, frames: [], alone: false })
    expect(viewer().arrows).toEqual([])
    expect(viewer().ownArrows).toEqual([])
  })

  it('draws a 3 axis setup’s arrow facing a 3+2 setup’s frame', async () => {
    // Folder 1, 3+2 held +Z with the slot from +X (Frame 1); Folder 2, 3 axis from +X.
    const drawn = tilting(90, [{ tag: 'slot', direction: side }])
    const other = planOfFolders([
      { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
    ]).setups[0]!
    await openPage({ draft: { ...drawn, setups: [...drawn.setups, other] } })
    expect(viewer().arrows).toEqual([0, 1])
  })

  it('turns the part to face a 3+2 setup opened, and each of its frames, as it is held', async () => {
    stub.machines = [machine('dmu', 'DMU 50', ['3axis', '3+2'], 90)]
    // Folder A, 3 axis from +Z; Folder B, 3+2 held +X, the face tilted to from +Z (Frame 1).
    const drawn = {
      ...draftOf(),
      ...planInAViseOf(
        [
          { id: 'g1', name: 'Folder A', direction: up, features: [] },
          { id: 'g2', name: 'Folder B', direction: side, features: [] },
        ],
        'dmu',
      ),
    }
    await openPage({
      draft: {
        ...drawn,
        setups: [
          drawn.setups[0]!,
          { ...drawn.setups[1]!, process: '3+2', features: [{ tag: 'planned', direction: up }] },
        ],
      },
    })
    const make = (name: string) =>
      fireEvent.click(within(planTree()).getByRole('radio', { name: `Make ${name} active` }))
    make('Folder B')
    expect(viewer().viewDirection).toEqual(side)
    // A frame turns nothing: its marker stands out instead.
    make('Frame 1')
    expect(viewer().viewDirection).toEqual(side)
    expect(viewer().tiltReach?.open).toBe(0)
    make('Folder B')
    expect(viewer().viewDirection).toEqual(side)
    make('Folder A')
    expect(viewer().viewDirection).toEqual(up)
    // No camera reset asked for.
    expect(viewer().refocus ?? 0).toBe(0)
  })

  it('faces the first setup as it is held, with nothing open, where it is 3+2', async () => {
    const drawn = tilting(90, [{ tag: 'planned', direction: up }])
    await openPage({ draft: { ...drawn, setups: [{ ...drawn.setups[0]!, direction: side }] } })
    expect(viewer().viewDirection).toEqual(side)
  })

  describe('in Review Plan', () => {
    /** Toolpath's plan of Folder 1: its one setup, planned from it, cutting `tags`. */
    const cutting = (tags: Array<string>) =>
      planOf([
        {
          idx: 0,
          direction: up,
          statedSetup: 0,
          unmachined: [],
          actions: [{ idx: 0, toolName: 'T1', featureTags: tags }],
        },
      ])
    /** Folder 1, 3+2 on the DMU tilting 90°: the face from +Z (Frame 1), the slot from +X (Frame 2). */
    const framed = () => tilting(90, [{ tag: 'planned' }, { tag: 'slot', direction: side }])
    const resultRow = (name: string | RegExp) =>
      within(resultsTree()!).getByRole('button', { name })

    it('draws an open 3+2 setup’s reach with its machine Z, a marker for each frame its tree lists; a frame pressed, its line alone, as in Plan Part', async () => {
      await openPage({
        stage: 'review',
        draft: framed(),
        plan: cutting(['planned', 'slot']),
        count: 2,
      })
      expect(viewer().tiltReach ?? null).toBeNull()
      fireEvent.click(resultRow('Folder 1'))
      const reach = {
        direction: up,
        maxTiltDeg: 90,
        frames: [
          { direction: up, label: '1' },
          { direction: side, label: '2' },
        ],
      }
      expect(viewer().tiltReach).toMatchObject({ ...reach, open: null, alone: false })
      // Its machine Z, the way it is held, a line on the reach, as its frames are: no arrow.
      expect(viewer().arrows).toEqual([])
      fireEvent.click(resultRow('Frame 2'))
      expect(resultRow('Frame 2')).toHaveAttribute('aria-pressed', 'true')
      // The frame pressed, its line alone: no cap, no machine Z, no other frame, no arrow (as
      // in Plan Part); the setup pressed again, all of it back.
      expect(viewer().tiltReach).toMatchObject({
        frames: [{ direction: side, label: '2' }],
        open: 0,
        alone: true,
      })
      expect(viewer().arrows).toEqual([])
      expect(viewer().ownArrows).toEqual([])
      fireEvent.click(resultRow('Folder 1'))
      expect(viewer().tiltReach).toMatchObject({ ...reach, open: null, alone: false })
      expect(viewer().arrows).toEqual([])
      // A feature of Frame 2 selected from its row presses its frame: its line alone, as before,
      // and as Plan Part draws a feature selected in a frame.
      fireEvent.click(resultRow('Expand Frame 2'))
      fireEvent.click(resultRow('Open pocket'))
      expect(viewer().selection).toBeDefined()
      expect(viewer().tiltReach).toMatchObject({
        frames: [{ direction: side, label: '2' }],
        open: 0,
        alone: true,
      })
      expect(viewer().arrows).toEqual([])
    })

    /** Toolpath's setup of Folder 1 turned to both frames: the face from +Z, the slot from +X. */
    const turned = (): EnginePlan => ({
      ...cutting(['planned', 'slot']),
      setupPlan: {
        setups: [
          {
            orientations: [
              { direction: up, features: ['planned'] },
              { direction: side, features: ['slot'] },
            ],
          },
        ],
      },
    })

    it('paints and lists each frame of a 3+2 setup in its own colour, the setup in its hold’s', async () => {
      await openPage({ stage: 'review', draft: framed(), plan: turned(), count: 2 })
      // The slot, cut from +X, in its own colour (2); the face, from +Z, in the setup's (1).
      expect(paintOf(4)?.color).toBe(2)
      expect(paintOf(1)?.color).toBe(1)
      expect(resultGlyphColor('Folder 1')).toBe('rgb(0, 0, 1)')
      expect(resultGlyphColor('Frame 1')).toBe('rgb(0, 0, 1)')
      expect(resultGlyphColor('Frame 2')).toBe('rgb(0, 0, 2)')
    })

    it('paints each frame of a 3+2 setup by its features’ directions where the plan states no orientations', async () => {
      // No `setupPlan`: Toolpath's setup of Folder 1 reads as +Z alone, the slot read from +X all the same.
      await openPage({
        stage: 'review',
        draft: framed(),
        plan: cutting(['planned', 'slot']),
        count: 2,
      })
      expect(paintOf(4)?.color).toBe(2)
      expect(paintOf(1)?.color).toBe(1)
    })

    it('paints each frame of a 3+2 setup by its features’ directions where the plan starts it at a frame', async () => {
      await openPage({
        stage: 'review',
        draft: framed(),
        plan: planOf([{ ...cutting(['planned', 'slot']).setups[0]!, direction: side }]),
        count: 2,
      })
      expect(paintOf(4)?.color).toBe(2)
      expect(paintOf(1)?.color).toBe(1)
    })

    it('paints each frame of a 3+2 setup by its features’ directions where the plan states one way', async () => {
      await openPage({
        stage: 'review',
        draft: framed(),
        plan: {
          ...cutting(['planned', 'slot']),
          setupPlan: {
            setups: [{ orientations: [{ direction: up, features: ['planned', 'slot'] }] }],
          },
        },
        count: 2,
      })
      expect(paintOf(4)?.color).toBe(2)
      expect(paintOf(1)?.color).toBe(1)
    })

    it('keeps a stated setup’s colour from Plan Part, a way Toolpath tilted to coloured after it', async () => {
      // Folder 1, 3+2 held +Z stating the face from +Z alone; Folder 2, 3 axis from +X. Toolpath
      // tilts Folder 1 to +X too, for the slot.
      const drawn = tilting(90, [{ tag: 'planned' }])
      const other = planOfFolders([
        { id: 'f2', name: 'Folder 2', direction: side, features: [], groups: [] },
      ]).setups[0]!
      const draft = { ...drawn, setups: [...drawn.setups, other] }
      const plan: EnginePlan = {
        ...planOf([
          {
            idx: 0,
            direction: up,
            statedSetup: 0,
            unmachined: [],
            actions: [{ idx: 0, toolName: 'T1', featureTags: ['planned', 'slot'] }],
          },
          { idx: 1, direction: side, statedSetup: 1, unmachined: [], actions: [] },
        ]),
        setupPlan: {
          setups: [
            {
              orientations: [
                { direction: up, features: ['planned'] },
                { direction: side, features: ['slot'] },
              ],
            },
            { orientations: [{ direction: side, features: [] }] },
          ],
        },
      }
      await openPage({ draft, plan, count: 2 })
      expect(treeGlyphColor('Folder 2')).toBe('rgb(0, 0, 2)')
      atStage('review')
      expect(resultGlyphColor('Folder 2')).toBe('rgb(0, 0, 2)')
      // Folder 1's +X, a way only Toolpath tilted it to: the first colour no stated row has.
      expect(resultGlyphColor('Frame 2')).toBe('rgb(0, 0, 3)')
    })

    it('paints a plan not of the saved setups by each of Toolpath’s setups, held along its first direction', async () => {
      await openPage({
        stage: 'review',
        draft: { ...framed(), changed: true },
        part: CHANGED,
        plan: turned(),
        count: 2,
      })
      // The slot in its own +X colour; the setup in its first direction's.
      expect(paintOf(4)?.color).toBe(2)
      expect(resultGlyphColor('Setup 1')).toBe('rgb(0, 0, 1)')
    })

    it('numbers each marker as its frame in the tree, a frame with nothing planned left out', async () => {
      await openPage({ stage: 'review', draft: framed(), plan: cutting(['slot']) })
      expect(within(resultsTree()!).queryByRole('button', { name: 'Frame 1' })).toBeNull()
      fireEvent.click(resultRow('Frame 2'))
      expect(viewer().tiltReach?.frames).toEqual([{ direction: side, label: '2', color: 2 }])
    })

    it('draws one arrow for a 3+2 setup, the way it is held; a frame pointed at draws its setup’s reach, its line standing out, no arrow bouncing, as in Plan Part', async () => {
      // Folder 1 held +Z, its one frame the slot, cut from +X: Toolpath's setup of it starts at +X.
      await openPage({
        stage: 'review',
        draft: tilting(90, [{ tag: 'slot', direction: side }]),
        plan: planOf([{ ...cutting(['slot']).setups[0]!, direction: side }]),
      })
      expect(viewer().arrows).toEqual([0])
      const rowOf = (name: string) =>
        resultRow(name).closest<HTMLElement>('[data-setup-row] > div')!
      expect(viewer().tiltReach ?? null).toBeNull()
      // The frame's line on its setup's reach stands out: no arrow of its own +X bounces.
      fireEvent.pointerEnter(rowOf('Frame 1'))
      expect(viewer().bouncingArrow).toBeNull()
      expect(viewer().arrows).toEqual([0])
      expect(viewer().tiltReach).toMatchObject({
        direction: up,
        frames: [{ direction: side, label: '1' }],
        open: 0,
        alone: false,
        picking: false,
      })
      fireEvent.pointerLeave(rowOf('Frame 1'))
      expect(viewer().tiltReach ?? null).toBeNull()
      expect(viewer().bouncingArrow).toBeNull()
      // The setup's row, its machine Z.
      fireEvent.pointerEnter(rowOf('Folder 1'))
      expect(viewer().bouncingArrow).toBe(0)
    })

    it('dots a hole’s setup in the Holes box in the colour its row in the tree is drawn', async () => {
      // Folder 1 held +Z, stating only the slot from +X: Toolpath's setup of it starts at +X.
      const setup = cutting(['slot', 'h1', 'h2', 'h3']).setups[0]!
      stub.model = HOLE_MODEL
      stub.sheets = HOLE_SHEETS
      await openPage({
        draft: tilting(90, [{ tag: 'slot', direction: side }]),
        plan: planOf([{ ...setup, direction: side }]),
      })
      atStage('review')
      expect(resultGlyphColor('Folder 1')).toBe('rgb(0, 0, 1)')
      fireEvent.click(await within(resultsTree()!).findByRole('button', { name: /^Holes/ }))
      const holes = screen.getByRole('region', { name: 'Holes' })
      const dots = [...holes.querySelectorAll<HTMLElement>('td span.rounded-full')]
      expect(dots.length).toBeGreaterThan(0)
      // The setup's +Z colour, not that of +X, the way its first frame is cut from.
      for (const dot of dots) {
        expect(dot.style.backgroundColor).toBe('rgb(0, 0, 1)')
      }
    })

    it('bounces no arrow while a 3+2 setup or its frame is open, its reach drawn', async () => {
      await openPage({
        stage: 'review',
        draft: tilting(90, [{ tag: 'slot', direction: side }]),
        plan: planOf([{ ...cutting(['slot']).setups[0]!, direction: side }]),
      })
      const hover = () =>
        fireEvent.pointerEnter(resultRow('Frame 1').closest<HTMLElement>('[data-setup-row] > div')!)
      for (const opened of ['Folder 1', 'Frame 1']) {
        fireEvent.click(resultRow(opened))
        expect(viewer().tiltReach).not.toBeNull()
        hover()
        expect(viewer().bouncingArrow).toBeNull()
      }
    })

    it('makes a frame’s line stand out while its row is pointed at, its 3+2 setup open, as in Plan Part', async () => {
      await openPage({
        stage: 'review',
        draft: framed(),
        plan: cutting(['planned', 'slot']),
        count: 2,
      })
      const rowOf = (name: string) =>
        resultRow(name).closest<HTMLElement>('[data-setup-row] > div')!
      fireEvent.click(resultRow('Folder 1'))
      expect(viewer().tiltReach).toMatchObject({ open: null, alone: false })
      fireEvent.pointerEnter(rowOf('Frame 2'))
      expect(viewer().tiltReach).toMatchObject({ open: 1, alone: false })
      expect(viewer().bouncingArrow).toBeNull()
      fireEvent.pointerLeave(rowOf('Frame 2'))
      expect(viewer().tiltReach?.open).toBeNull()
      // The setup's own row: no frame's line.
      fireEvent.pointerEnter(rowOf('Folder 1'))
      expect(viewer().tiltReach?.open).toBeNull()
    })

    it('draws one arrow for each of a plan’s setups not of the saved ones, its first direction', async () => {
      await openPage({
        stage: 'review',
        draft: { ...framed(), changed: true },
        part: CHANGED,
        plan: turned(),
        count: 2,
      })
      expect(viewer().arrows).toEqual([0])
    })

    it('draws a 3 axis setup’s arrow, and no reach', async () => {
      await openPage({ stage: 'review' })
      fireEvent.click(resultRow('Folder 1'))
      expect(viewer().tiltReach ?? null).toBeNull()
      expect(viewer().arrows).toEqual([0])
    })

    it('draws no reach for a plan not of the saved setups', async () => {
      await openPage({
        stage: 'review',
        draft: { ...framed(), changed: true },
        part: CHANGED,
        plan: cutting(['planned', 'slot']),
        count: 2,
      })
      fireEvent.click(resultRow('Setup 1'))
      expect(viewer().tiltReach ?? null).toBeNull()
    })

    it('faces a 3+2 setup as it is held, open or first with none open, and keeps it so for each frame', async () => {
      // Folder 1 held +Z, its one frame the slot, cut from +X: Toolpath's setup of it starts at +X.
      await openPage({
        stage: 'review',
        draft: tilting(90, [{ tag: 'slot', direction: side }]),
        plan: planOf([{ ...cutting(['slot']).setups[0]!, direction: side }]),
      })
      expect(viewer().viewDirection).toEqual(up)
      fireEvent.click(resultRow('Folder 1'))
      expect(viewer().viewDirection).toEqual(up)
      fireEvent.click(resultRow('Frame 1'))
      expect(viewer().tiltReach?.open).toBe(0)
      expect(viewer().viewDirection).toEqual(up)
      fireEvent.click(resultRow('Folder 1'))
      expect(viewer().viewDirection).toEqual(up)
      // No camera reset asked for.
      expect(viewer().refocus ?? 0).toBe(0)
    })

    it('lights the tool direction of the frame pressed, and none with its 3+2 setup pressed, as Plan Part does', async () => {
      await openPage({
        stage: 'review',
        draft: framed(),
        plan: cutting(['planned', 'slot']),
        count: 2,
      })
      fireEvent.click(resultRow('Folder 1'))
      expect(viewer().activeDirection).toBeNull()
      fireEvent.click(resultRow('Frame 2'))
      expect(viewer().activeDirection).toBe(1)
      expect(viewer().viewDirection).toEqual(up)
      fireEvent.click(resultRow('Folder 1'))
      expect(viewer().activeDirection).toBeNull()
    })

    it.each([
      ['no orientations', cutting(['planned', 'slot'])],
      ['each frame stated', turned()],
    ])(
      'selects every frame of a 3+2 setup open, and only the frame pressed, as Plan Part does (plan with %s)',
      async (_, plan) => {
        await openPage({ stage: 'review', draft: framed(), plan, count: 2 })
        fireEvent.click(resultRow('Folder 1'))
        // Directions: the face from Frame 1, the slot from Frame 2, each in its own colour.
        expect([paintOf(1)?.color, paintOf(4)?.color]).toEqual([1, 2])
        fireEvent.click(resultRow('Frame 2'))
        // Frame 2 pressed: the face, Frame 1's, another direction's.
        expect([paintOf(1)?.color, paintOf(4)?.color]).toEqual([OTHER_FOLDER_COLOR, 2])
        fireEvent.click(resultRow('Folder 1'))
        chooseView('Selected')
        expect([paintOf(1)?.color, paintOf(4)?.color]).toEqual([1, 2])
        fireEvent.click(resultRow('Frame 2'))
        expect([paintOf(1), paintOf(4)?.color]).toEqual([undefined, 2])
      },
    )

    it('selects a 3 axis setup’s faces open, as before', async () => {
      await openPage({ stage: 'review' })
      fireEvent.click(resultRow('Folder 1'))
      expect(paintOf(1)?.color).toBe(1)
      chooseView('Selected')
      expect(paintOf(1)?.color).toBe(1)
    })
  })

  it('says a feature clicked on the part from beyond the tilt is out of reach', async () => {
    await openPage({ draft: tilting(45) })
    openFolder()
    // Region 4 faces the side, 90° away.
    await clickPart(facePick(4, side))
    expect(
      await screen.findByText('Folder 1 can’t reach 90° toward +X: its machine tilts at most 45°.'),
    ).toBeInTheDocument()
  })
})
