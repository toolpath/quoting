import { act, render, waitFor } from '@testing-library/react'
import { Dialog } from '@toolpath/ui'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanDirection } from '@toolpath/plan'
import {
  ApiError,
  applyAssemblyPlans,
  fetchEnginePlan,
  fetchFeatureSheets,
  fetchPartEstimate,
  fetchPartMesh,
  fetchPartReport,
  fetchPlanDraft,
  savePlanDraft,
  type EstimateStatePayload,
  type PartSummary,
} from '../api'
import { forgetPartReports, reportKeyOf } from '../estimate/part-reports'
import { PartViewer } from '../estimate/part-viewer'
import { useHeldEdits } from './assembly-tree'
import { createDraftStore, PartDraftHost, useDraftStore, type DraftStore } from './part-drafts'
import type { PlanDraft } from './plan-draft'
import { readPlanEdits, writePlanEdits } from './plan-edits-storage'
import { PlanShell } from './plan-shell'
import { forgetEngineReads } from './read-queue'
import { UnitsProvider } from '../common/units-context'
import { ViewerPrefsProvider } from '../common/viewer-prefs-context'
import { setupIdsOf, threeAxisSetup } from './draft-test-support'
import { applyHeldPlans, CHANGED_ELSEWHERE, type PartDraft } from './use-plan-draft'
import type * as ApiModule from '../api'
import type * as ToolpathViewerModule from '@toolpath/viewer'
import type * as ViewerToolsModule from '../estimate/viewer-tools'

/*
  An assembly's parts, one host per part in the Plan page's shell: what each reads of its part and
  in what order, what a part switch keeps, what Undo reaches, and what an assembly's Apply sends and
  lets go. The parts' pages are stand-ins reading the store as `PartPlan` does; the drafts and reads
  are the real hooks', the server's answers stubs. The shell's viewer is its own, reading its
  ghosts and, where a test opens one, the part open's viewer; only three.js is stood in for.
*/

/** The workspace's machines, read: none. */
const NO_MACHINES = { profiles: [], loading: false, error: null, reload: () => undefined }

const draft: PlanDraft = {
  setups: [],
  mayAddSetups: true,
  done: [],
  doneKernel: null,
  holeSplits: [],
  kernelVersion: null,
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

const UP: PlanDirection = { x: 0, y: 0, z: 1 }

/** A part's report as the server serves it: drawable, with one pocket on faces 2 and 3. */
const reportOf = (partId: string) => ({
  partId,
  regions: [{ triangleEnd: 4 }],
  meshTriangleCount: 4,
  kernelVersion: 'k1',
  candidateDirections: [UP],
  features: [{ tag: 'pocket', featureType: 'pocket', regionIdxs: [2, 3], machiningDirection: UP }],
})

// The viewer's three.js stood in for: what the shell's canvas and the part's viewer read is real.
vi.mock('../viewer/viewer-canvas', () => ({
  ViewerHost: ({ children }: { children: ReactNode }) => <>{children}</>,
  FixturedPart: ({ children }: { children: ReactNode }) => <>{children}</>,
  PartContent: () => null,
  ViewerCanvas: () => null,
}))
vi.mock('../viewer/assembly-parts', () => ({ AssemblyParts: () => null }))
vi.mock('@toolpath/viewer', async (original) => ({
  ...(await original<typeof ToolpathViewerModule>()),
  useViewerControls: () => ({ reset: () => undefined }),
}))
vi.mock('../estimate/viewer-tools', async (original) => ({
  ...(await original<typeof ViewerToolsModule>()),
  ViewerTools: () => null,
}))
// The report is the model as read, as the package's reading of one like it would be.
vi.mock('@toolpath/viewer/engine', () => ({
  normalizePartReport: (report: ReturnType<typeof reportOf>) => ({ ...report, regions: [] }),
}))
vi.mock('../api', async (original) => {
  const api = await original<typeof ApiModule>()
  return {
    ...api,
    // The workspace's machines: none, read. A read that failed would hold every part's page as
    // failed.
    machineProfileApi: { ...api.machineProfileApi, list: async () => [] },
    fetchPlanDraft: vi.fn(),
    savePlanDraft: vi.fn(),
    applyAssemblyPlans: vi.fn(),
    fetchPartReport: vi.fn(),
    fetchPartMesh: vi.fn(),
    fetchFeatureSheets: vi.fn(),
    fetchEnginePlan: vi.fn(),
    fetchPartEstimate: vi.fn(),
  }
})

const reads = vi.mocked(fetchPlanDraft)
const saves = vi.mocked(savePlanDraft)
const together = vi.mocked(applyAssemblyPlans)
const reports = vi.mocked(fetchPartReport)
const sheets = vi.mocked(fetchFeatureSheets)
const plans = vi.mocked(fetchEnginePlan)
const estimates = vi.mocked(fetchPartEstimate)
const meshes = vi.mocked(fetchPartMesh)

/** The Engine-relayed reads made, in order, by part: report, sheets, plan, estimate. */
let relayed: Array<string> = []
/** How many Engine-relayed reads are out now, and the most there have been at once. */
const inFlight = { now: 0, most: 0 }
/** Count `answer` as one Engine-relayed read of `partId` while it is out. */
const relay = async <T,>(what: string, partId: string, answer: () => Promise<T>): Promise<T> => {
  relayed.push(`${what}:${partId}`)
  inFlight.now += 1
  inFlight.most = Math.max(inFlight.most, inFlight.now)
  try {
    return await answer()
  } finally {
    inFlight.now -= 1
  }
}
/** Each part's report, held back until let go where a test says so. */
let reportGate: ((partId: string) => Promise<void>) | null = null

const ESTIMATE = {
  dfm: null,
  baseline: null,
  state: { kind: 'priced', review: 'new', edited: false },
} as unknown as EstimateStatePayload

const member = (id: string) =>
  ({
    id,
    name: id,
    assemblyId: 'frame',
    count: 1,
    directionsVersion: 0,
    stage: 'setup',
    planned: true,
    state: { kind: 'priced', review: 'new', edited: false },
  }) as unknown as PartSummary
const BRACKET = member('bracket')
const BOLT = member('bolt')
const PARTS = [BRACKET, BOLT]

const stub: { store: DraftStore | null; held: ReadonlySet<string> } = {
  store: null,
  held: new Set(),
}

/** Where the shell's drafts are read, as the parts' pages read them, and its held marks. */
const Reader = ({ parts }: { parts: ReadonlyArray<PartSummary> }) => {
  stub.store = useDraftStore()
  stub.held = useHeldEdits(parts)
  return null
}

const shell = (
  activeId: string | null,
  {
    parts = PARTS,
    assembly = true,
    viewer = false,
  }: {
    parts?: ReadonlyArray<PartSummary>
    assembly?: boolean
    /** The part open's page draws its viewer, as `PartPlan` does. */
    viewer?: boolean
  } = {},
): ReactNode => (
  <Dialog.Provider>
    <UnitsProvider>
      <ViewerPrefsProvider>
        <PlanShell
          parts={parts}
          assembly={assembly}
          activeId={activeId}
          onPickPart={() => undefined}
          locked={false}
          page={
            viewer
              ? (part, active) =>
                  active ? (
                    <PartViewer partId={part.id} analysis="ready" reportKey={reportKeyOf(part)} />
                  ) : null
              : undefined
          }
        >
          <Reader parts={parts} />
        </PlanShell>
      </ViewerPrefsProvider>
    </UnitsProvider>
  </Dialog.Provider>
)

/** Part `partId`'s draft as its host has published it. */
const draftOf = (partId: string): PartDraft => {
  const found = stub.store?.draftOf(partId)
  if (!found) {
    throw new Error(`No draft of ${partId}`)
  }
  return found
}
/** Part `partId`'s draft read and its model in: what its edits wait for. */
const ready = (partId: string) =>
  waitFor(() => {
    expect(stub.store?.draftOf(partId)?.state.state).toBe('ready')
    expect(stub.store?.entryOf(partId)?.inputs.load.state).toBe('ready')
  })
const setupIds = (partId: string) => {
  const { state } = draftOf(partId)
  return state.state === 'ready' ? setupIdsOf(state.draft.setups) : null
}

const addSetup = (partId: string, id: string) =>
  act(() => {
    draftOf(partId).editPlan({
      kind: 'addSetup',
      direction: UP,
      id: id,
    })
  })

/** The assembly's Apply answers each part sent as saved at version 2. */
const appliesAll = () =>
  together.mockImplementation(async (_id, parts) => ({
    stage: 'review',
    parts: parts.map((each) => ({ ...draft, ...each, version: 2, changed: true })),
  }))

/** Past the moment held edits settle before they are kept for a reload. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 400))

beforeEach(() => {
  localStorage.clear()
  forgetPartReports()
  forgetEngineReads()
  relayed = []
  inFlight.now = 0
  inFlight.most = 0
  reportGate = null
  reads.mockReset()
  reads.mockResolvedValue(draft)
  reports.mockReset()
  reports.mockImplementation((partId) =>
    relay('report', partId, async () => {
      await reportGate?.(partId)
      return reportOf(partId)
    }),
  )
  sheets.mockReset()
  sheets.mockImplementation((partId) => relay('sheets', partId, async () => ({ sheets: {} })))
  plans.mockReset()
  plans.mockImplementation((partId) =>
    relay('plan', partId, async () => {
      throw new ApiError('Not planned yet.', 404, { error: 'not_planned' })
    }),
  )
  estimates.mockReset()
  estimates.mockImplementation((partId) => relay('estimate', partId, async () => ESTIMATE))
  meshes.mockReset()
  meshes.mockImplementation((partId) =>
    relay('mesh', partId, async () => ({ meshGlbUrl: `/${partId}.glb` })),
  )
  saves.mockReset()
  together.mockReset()
  stub.store = null
  stub.held = new Set()
})

describe('an assembly’s plan drafts', () => {
  it('reads every part’s draft once, as the shell opens', async () => {
    render(shell('bracket'))
    await ready('bracket')
    await ready('bolt')
    expect(reads.mock.calls.map(([partId]) => partId).sort()).toEqual(['bolt', 'bracket'])
  })

  it('keeps a part’s edits and Undo history across part switches, in memory', async () => {
    const view = render(shell('bracket'))
    await ready('bracket')
    addSetup('bracket', 'a')
    // Nothing kept in the browser: what comes back is the host's own.
    localStorage.clear()
    view.rerender(shell('bolt'))
    view.rerender(shell(null))
    view.rerender(shell('bracket'))
    expect(setupIds('bracket')).toEqual(['a'])
    expect(draftOf('bracket').unsaved).toBe(true)
    expect(draftOf('bracket').canUndo).toBe(true)
    expect(reads).toHaveBeenCalledTimes(2)
    act(() => {
      draftOf('bracket').undo()
    })
    expect(setupIds('bracket')).toEqual([])
  })

  it('undoes and redoes only the part whose draft is asked', async () => {
    render(shell('bolt'))
    await ready('bracket')
    await ready('bolt')
    addSetup('bracket', 'a')
    addSetup('bolt', 'b')
    act(() => {
      draftOf('bolt').undo()
    })
    expect(setupIds('bolt')).toEqual([])
    expect(setupIds('bracket')).toEqual(['a'])
    act(() => {
      draftOf('bolt').redo()
    })
    expect(setupIds('bolt')).toEqual(['b'])
    expect(draftOf('bracket').canRedo).toBe(false)
  })

  it('marks the parts holding edits from their drafts, not the browser', async () => {
    render(shell(null))
    await ready('bolt')
    addSetup('bolt', 'b')
    localStorage.clear()
    await waitFor(() => expect([...stub.held]).toEqual(['bolt']))
  })

  it('applies every part’s edits in the one Apply, and none is written back after', async () => {
    appliesAll()
    render(shell('bracket'))
    await ready('bracket')
    await ready('bolt')
    addSetup('bracket', 'a')
    addSetup('bolt', 'b')
    // The other part's edits not yet kept for a reload: its write is made before the send.
    expect(readPlanEdits('bolt')).toBeNull()
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({ kind: 'applied', stage: 'review' })
    expect(together).toHaveBeenCalledOnce()
    const [id, sent] = together.mock.calls[0]!
    expect(id).toBe('frame')
    expect(sent.map((each) => [each.partId, setupIdsOf(each.setups)])).toEqual([
      ['bracket', ['a']],
      ['bolt', ['b']],
    ])
    expect(saves).not.toHaveBeenCalled()
    // Each draft takes up its plan as saved, at once: nothing held, no read again.
    expect(draftOf('bracket').unsaved).toBe(false)
    expect(draftOf('bolt').unsaved).toBe(false)
    expect(setupIds('bolt')).toEqual(['b'])
    expect(reads).toHaveBeenCalledTimes(2)
    await act(settle)
    expect(readPlanEdits('bracket')).toBeNull()
    expect(readPlanEdits('bolt')).toBeNull()
  })

  it('applies every part’s edits from the assembly’s panel the same way', async () => {
    appliesAll()
    render(shell(null))
    await ready('bolt')
    addSetup('bolt', 'b')
    await act(async () => {
      await applyHeldPlans(
        'frame',
        () => stub.store!.heldPlans(null),
        async () => false,
      )
    })
    expect(together.mock.calls[0]![1].map((each) => each.partId)).toEqual(['bolt'])
    expect(draftOf('bolt').unsaved).toBe(false)
    await act(settle)
    expect(readPlanEdits('bolt')).toBeNull()
  })

  it('keeps every part’s edits where the Apply is refused', async () => {
    together.mockRejectedValue(new Error('Pick a stock.'))
    render(shell('bracket'))
    await ready('bracket')
    await ready('bolt')
    addSetup('bracket', 'a')
    addSetup('bolt', 'b')
    await act(async () => {
      await draftOf('bracket').apply()
    })
    expect(draftOf('bracket').unsaved).toBe(true)
    expect(draftOf('bolt').unsaved).toBe(true)
    // Kept for a reload, the other part's at once.
    expect(setupIdsOf(readPlanEdits('bolt')?.intent.setups)).toEqual(['b'])
  })
})

describe('a host never takes another part', () => {
  it('writes a part’s edits under its own id as it goes, another part’s host reading afresh', async () => {
    const view = render(shell('bracket', { parts: [BRACKET] }))
    await ready('bracket')
    addSetup('bracket', 'a')
    const SPACER = member('spacer')
    view.rerender(shell('spacer', { parts: [SPACER] }))
    await ready('spacer')
    expect(setupIdsOf(readPlanEdits('bracket')?.intent.setups)).toEqual(['a'])
    expect(readPlanEdits('spacer')).toBeNull()
    expect(setupIds('spacer')).toEqual([])
    expect(stub.store?.draftOf('bracket')).toBeNull()
  })

  it('refuses to be handed another part', () => {
    const store = createDraftStore()
    const host = (part: PartSummary) => (
      <Dialog.Provider>
        <UnitsProvider>
          <ViewerPrefsProvider>
            <PartDraftHost
              store={store}
              part={part}
              closed={false}
              assembly={null}
              machines={NO_MACHINES}
            />
          </ViewerPrefsProvider>
        </UnitsProvider>
      </Dialog.Provider>
    )
    const view = render(host(BRACKET))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => view.rerender(host(BOLT))).toThrow(/bracket was handed part bolt/)
    vi.mocked(console.error).mockRestore()
  })
})

describe('a part alone ×1', () => {
  it('has one host, whose Apply is its own', async () => {
    saves.mockResolvedValue({ ...draft, version: 2, changed: true, stage: 'review' })
    render(shell('bracket', { parts: [BRACKET], assembly: false }))
    await ready('bracket')
    expect(reads.mock.calls.map(([partId]) => partId)).toEqual(['bracket'])
    addSetup('bracket', 'a')
    await act(async () => {
      await draftOf('bracket').apply()
    })
    expect(saves).toHaveBeenCalledOnce()
    expect(together).not.toHaveBeenCalled()
    expect(draftOf('bracket').unsaved).toBe(false)
  })
})

/** Hold every part's report back until `release` lets them all go. */
const holdReports = () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  reportGate = () => gate
  return () => act(async () => release())
}

const entryOf = (partId: string) => {
  const found = stub.store?.entryOf(partId)
  if (!found) {
    throw new Error(`No entry of ${partId}`)
  }
  return found
}

describe('what each part reads of itself', () => {
  const FIVE = ['p1', 'p2', 'p3', 'p4', 'p5'].map(member)

  it('reads the part open first, then the others, never more than three at once, its viewer’s and ghosts’ too', async () => {
    const release = holdReports()
    render(shell('p4', { parts: FIVE, viewer: true }))
    // The part open's reads go out first, the cap's worth of them.
    await waitFor(() => expect(relayed.length).toBeGreaterThanOrEqual(3))
    expect(relayed.slice(0, 3).every((read) => read.endsWith(':p4'))).toBe(true)
    // Reports held back: three are out, the rest wait their turn.
    await waitFor(() => expect(inFlight.now).toBe(3))
    expect(relayed.filter((read) => read.startsWith('report:'))).toHaveLength(3)
    await release()
    for (const part of FIVE) {
      await ready(part.id)
    }
    expect(inFlight.most).toBe(3)
    // Every part's report and sheets, each read once: its host, its ghost and its viewer share it.
    for (const part of FIVE) {
      expect(relayed.filter((read) => read === `report:${part.id}`)).toHaveLength(1)
      expect(relayed.filter((read) => read === `sheets:${part.id}`)).toHaveLength(1)
    }
    // The viewer's own read, in the same queue.
    expect(relayed).toContain('mesh:p4')
  })

  it('drops the reads still waiting as the shell goes', async () => {
    const release = holdReports()
    const view = render(shell('p4', { parts: FIVE, viewer: true }))
    await waitFor(() => expect(inFlight.now).toBe(3))
    const asked = relayed.length
    view.unmount()
    await release()
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    // Nothing of the gone shell's is read after: neither the parts' reports nor their sheets.
    expect(relayed.slice(asked)).toEqual([])
  })

  it('holds two shells to three reads at once between them', async () => {
    const release = holdReports()
    const others = ['q1', 'q2', 'q3'].map(member)
    render(shell('p1', { parts: FIVE.slice(0, 3) }))
    render(shell('q1', { parts: others }))
    await waitFor(() => expect(inFlight.now).toBe(3))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(inFlight.most).toBe(3)
    await release()
    for (const part of others) {
      await waitFor(() => expect(relayed).toContain(`sheets:${part.id}`))
    }
    expect(inFlight.most).toBe(3)
  })

  it('reads a part’s sheets, plan and estimate again after Toolpath’s wait, where it refuses them as too many', async () => {
    const throttled = () =>
      Promise.reject(new ApiError('Toolpath asked us to wait.', 429, { retryAfter: 0.01 }))
    const PLAN = { setups: [] } as unknown as Awaited<ReturnType<typeof fetchEnginePlan>>
    sheets.mockImplementationOnce(throttled)
    plans.mockReset()
    plans.mockImplementationOnce(throttled).mockResolvedValue(PLAN)
    estimates.mockImplementationOnce(throttled)
    render(shell('bracket', { parts: [BRACKET], assembly: false }))
    await ready('bracket')
    await waitFor(() => {
      const { inputs } = entryOf('bracket')
      expect(inputs.sheets.status).toBe('ready')
      expect(inputs.enginePlan).toBe(PLAN)
      expect(inputs.summary.state).toBe('ready')
    })
    expect(sheets).toHaveBeenCalledTimes(2)
    expect(plans).toHaveBeenCalledTimes(2)
    expect(estimates).toHaveBeenCalledTimes(2)
  })

  describe('a report refused as too many past the queue’s own waits', () => {
    /** Toolpath's 429, asking for `seconds`' wait. */
    const throttled = (seconds: number) =>
      Promise.reject(new ApiError('Toolpath asked us to wait.', 429, { retryAfter: seconds }))
    /** Bolt's report reads made. */
    const boltReads = () => reports.mock.calls.filter(([partId]) => partId === 'bolt').length
    const boltLoad = () => entryOf('bolt').inputs.load.state

    it('is read again after a wait of the host’s own, the refusal said meanwhile', async () => {
      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => (release = resolve))
      reports.mockImplementation((partId) => {
        if (partId !== 'bolt') {
          return relay('report', partId, async () => reportOf(partId))
        }
        // The read and the queue's two again refused; the host's own held back, then answered.
        return boltReads() <= 3
          ? throttled(0.01)
          : relay('report', partId, async () => {
              await held
              return reportOf(partId)
            })
      })
      render(shell('bracket'))
      await waitFor(() => expect(boltReads()).toBe(4))
      expect(boltLoad()).toBe('error')
      release()
      await ready('bolt')
    })

    it('is read again at once as the part opens, not after the wait', async () => {
      reports.mockImplementation((partId) => {
        if (partId !== 'bolt') {
          return relay('report', partId, async () => reportOf(partId))
        }
        // The queue's waits short; the last refusal asks a minute's, which the host waits.
        const made = boltReads()
        return made <= 3 ? throttled(made === 3 ? 60 : 0.01) : Promise.resolve(reportOf(partId))
      })
      const view = render(shell('bracket'))
      await waitFor(() => expect(boltLoad()).toBe('error'))
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(boltReads()).toBe(3)
      view.rerender(shell('bolt'))
      await ready('bolt')
      expect(boltReads()).toBe(4)
    })
  })

  it('works out each part’s tree once, again only as that part changes', async () => {
    const view = render(shell('bracket'))
    await ready('bracket')
    await ready('bolt')
    const bracket = entryOf('bracket').details
    const bolt = entryOf('bolt').details
    addSetup('bolt', 'b')
    view.rerender(shell('bolt'))
    view.rerender(shell(null))
    expect(entryOf('bracket').details).toBe(bracket)
    expect(entryOf('bolt').details).not.toBe(bolt)
    expect(entryOf('bolt').details.constraints.setups.map((setup) => setup.id)).toEqual(['b'])
  })

  it('gives a part not open its real rules, edited through the store and applied with its kernel', async () => {
    appliesAll()
    render(shell(null))
    await ready('bolt')
    expect(entryOf('bolt').inputs.rules?.regionsOf('pocket')).toEqual([2, 3])
    let done: unknown
    act(() => {
      done = draftOf('bolt').editPlan({
        kind: 'assignFrom',
        tag: 'pocket',
        direction: UP,
        id: 'f1',
      })
    })
    expect(done).toMatchObject({ facts: expect.anything() })
    expect(draftOf('bolt').unsaved).toBe(true)
    await act(async () => {
      await applyHeldPlans(
        'frame',
        () => stub.store!.heldPlans(null),
        async () => false,
      )
    })
    // Its pins are numbered by the kernel its model was read with: the store's, not asked again.
    expect(together.mock.calls[0]![1]).toMatchObject([{ partId: 'bolt', kernelVersion: 'k1' }])
    expect(relayed.filter((read) => read === 'report:bolt')).toHaveLength(1)
  })

  it('edits, undoes and applies nothing until the part’s model is in', async () => {
    const release = holdReports()
    render(shell('bolt'))
    await waitFor(() => expect(draftOf('bolt').state.state).toBe('ready'))
    expect(entryOf('bolt').inputs.load.state).toBe('loading')
    expect(entryOf('bolt').inputs.rules).toBeNull()
    act(() => {
      expect(
        draftOf('bolt').editPlan({
          kind: 'addSetup',
          direction: UP,
          id: 'b',
        }),
      ).toBeNull()
    })
    expect(setupIds('bolt')).toEqual([])
    expect(draftOf('bolt').canUndo).toBe(false)
    await release()
    await ready('bolt')
    addSetup('bolt', 'b')
    expect(setupIds('bolt')).toEqual(['b'])
  })

  it('refuses an assembly’s Apply while a part holding edits is still being read, naming it', async () => {
    appliesAll()
    // Edits kept for the other part, which its draft restores; its report held back.
    writePlanEdits('bolt', {
      version: 1,
      intent: { setups: [], mayAddSetups: true, done: [7], doneKernel: 'k1' },
    })
    let releaseBolt: () => void = () => undefined
    const boltGate = new Promise<void>((resolve) => {
      releaseBolt = resolve
    })
    reportGate = (partId) => (partId === 'bolt' ? boltGate : Promise.resolve())
    render(shell('bracket'))
    await ready('bracket')
    await waitFor(() => expect(draftOf('bolt').unsaved).toBe(true))
    expect(entryOf('bolt').inputs.load.state).toBe('loading')
    addSetup('bracket', 'a')
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({
      kind: 'refused',
      reason: 'bolt is still being read: apply again in a moment.',
      partId: 'bolt',
    })
    expect(together).not.toHaveBeenCalled()
    // Read, it goes with the next Apply.
    await act(async () => releaseBolt())
    await ready('bolt')
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({ kind: 'applied', stage: 'review' })
    expect(together.mock.calls[0]![1].map((each) => each.partId)).toEqual(['bracket', 'bolt'])
  })

  it('keeps the figures in hand when a read again fails, saying why for the results', async () => {
    render(shell('bracket'))
    await ready('bracket')
    await waitFor(() => expect(entryOf('bracket').inputs.summary.state).toBe('ready'))
    estimates.mockImplementation((partId) =>
      relay('estimate', partId, async () => {
        throw new Error('offline')
      }),
    )
    act(() => entryOf('bracket').inputs.refreshEstimate())
    await waitFor(() =>
      expect(entryOf('bracket').inputs.resultsLoad).toEqual({ state: 'error', message: 'offline' }),
    )
    expect(entryOf('bracket').inputs.summary.state).toBe('ready')
  })

  it('reads a part’s estimate again into the store when asked', async () => {
    render(shell('bracket'))
    await ready('bracket')
    await waitFor(() => expect(entryOf('bracket').inputs.summary.state).toBe('ready'))
    const NEXT = { ...ESTIMATE, baseline: { stock: null } } as unknown as EstimateStatePayload
    estimates.mockImplementation((partId) => relay('estimate', partId, async () => NEXT))
    act(() => entryOf('bracket').inputs.refreshEstimate())
    await waitFor(() =>
      expect(entryOf('bracket').inputs.summary).toEqual({ state: 'ready', payload: NEXT }),
    )
    expect(entryOf('bracket').inputs.hasTimes).toBe(true)
  })
})

describe('a page on its own', () => {
  it('reads no report itself: its viewer’s, handed over, gives the part its rules', async () => {
    const store = createDraftStore({ readsReports: false })
    stub.store = store
    render(
      <Dialog.Provider>
        <UnitsProvider>
          <ViewerPrefsProvider>
            <PartDraftHost
              store={store}
              part={BRACKET}
              closed={false}
              assembly={null}
              machines={NO_MACHINES}
            />
          </ViewerPrefsProvider>
        </UnitsProvider>
      </Dialog.Provider>,
    )
    await waitFor(() => expect(draftOf('bracket').state.state).toBe('ready'))
    expect(entryOf('bracket').inputs.load.state).toBe('loading')
    act(() => entryOf('bracket').inputs.takeReport(reportOf('bracket'), reportKeyOf(BRACKET)))
    await ready('bracket')
    expect(entryOf('bracket').inputs.rules?.kernel).toBe('k1')
    expect(reports).not.toHaveBeenCalled()
  })
})

describe('a part with no model', () => {
  const FAILED = {
    ...member('bracket'),
    state: { kind: 'analysis_failed', error: 'Bad file' },
  } as unknown as PartSummary
  const INPUTS = { ...draft.inputs, materialId: 'm1', machineProfileId: 'x1' }
  const opened = async () => {
    render(shell('bracket', { parts: [FAILED], assembly: false }))
    await waitFor(() => expect(draftOf('bracket').state.state).toBe('ready'))
    expect(entryOf('bracket').inputs.load).toEqual({
      state: 'error',
      message: 'Toolpath could not analyze this part, so it has no model to plan on.',
    })
    expect(entryOf('bracket').inputs.rules).toBeNull()
  }

  it('changes its material and machine, undone and applied as ever', async () => {
    saves.mockImplementation(async (_partId, sent) => ({
      ...draft,
      ...sent,
      version: 2,
      changed: true,
      stage: 'review',
    }))
    await opened()
    act(() => {
      draftOf('bracket').editInputs(INPUTS)
    })
    const inputsNow = () => {
      const { state } = draftOf('bracket')
      return state.state === 'ready' ? state.draft.inputs : null
    }
    expect(inputsNow()).toMatchObject({ materialId: 'm1', machineProfileId: 'x1' })
    expect(draftOf('bracket').unsaved).toBe(true)
    expect(draftOf('bracket').canUndo).toBe(true)
    act(() => {
      draftOf('bracket').undo()
    })
    expect(inputsNow()).toMatchObject({ materialId: null, machineProfileId: null })
    act(() => {
      draftOf('bracket').redo()
    })
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({ kind: 'applied', stage: 'review' })
    expect(saves.mock.calls[0]![1]).toMatchObject({
      inputs: { materialId: 'm1', machineProfileId: 'x1' },
      kernelVersion: null,
    })
    expect(draftOf('bracket').unsaved).toBe(false)
    // Never read: there is no model to read.
    expect(reports).not.toHaveBeenCalled()
  })

  /** Plan edits kept in the browser from before: an ignored face, numbered by no model read. */
  const keepPlanEdits = (partId: string) =>
    writePlanEdits(partId, {
      version: 1,
      intent: { setups: [], mayAddSetups: true, done: [7], doneKernel: 'k1' },
    })
  const doneOf = (partId: string) => {
    const { state } = draftOf(partId)
    return state.state === 'ready' ? state.draft.done : null
  }

  it('takes no plan edit, and applies its inputs alone, its plan edits held back and said so', async () => {
    saves.mockImplementation(async (_partId, sent) => ({
      ...draft,
      ...sent,
      version: 2,
      changed: true,
      stage: 'review',
    }))
    keepPlanEdits('bracket')
    await opened()
    expect(draftOf('bracket').unsaved).toBe(true)
    act(() => {
      expect(
        draftOf('bracket').editPlan({
          kind: 'addSetup',
          direction: UP,
          id: 'a',
        }),
      ).toBeNull()
    })
    expect(setupIds('bracket')).toEqual([])
    act(() => {
      draftOf('bracket').editInputs(INPUTS)
    })
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({
      kind: 'applied',
      stage: 'review',
      notes: ['bracket’s plan edits wait for its model.'],
    })
    // The plan as saved, with the inputs as edited.
    expect(saves.mock.calls[0]![1]).toMatchObject({
      setups: [],
      mayAddSetups: true,
      done: [],
      inputs: INPUTS,
    })
    // The plan edits stay held.
    expect(doneOf('bracket')).toEqual([7])
    expect(draftOf('bracket').unsaved).toBe(true)
  })

  it('names the report’s kernel for the pins it was saved with, read in its turn', async () => {
    // Saved with a pin, and no kernel recorded: its inputs applied name the kernel of its report.
    reads.mockResolvedValue({
      ...draft,
      setups: [threeAxisSetup('f1', UP, ['pocket'])],
      kernelVersion: null,
    })
    saves.mockImplementation(async (_partId, sent) => ({
      ...draft,
      ...sent,
      version: 2,
      changed: true,
      stage: 'review',
    }))
    await opened()
    act(() => {
      draftOf('bracket').editInputs(INPUTS)
    })
    await act(async () => {
      await draftOf('bracket').apply()
    })
    expect(saves.mock.calls[0]![1]).toMatchObject({ kernelVersion: 'k1', inputs: INPUTS })
    // Through the queue of Engine-relayed reads, which hands every read its signal.
    expect(reports).toHaveBeenCalledWith('bracket', expect.any(AbortSignal))
  })

  it('says its plan edits wait where they are all it holds, and sends nothing', async () => {
    keepPlanEdits('bracket')
    await opened()
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({
      kind: 'refused',
      reason: 'bracket’s plan edits wait for its model.',
    })
    expect(saves).not.toHaveBeenCalled()
  })

  it('discards the plan edits kept from before, back to the plan as saved', async () => {
    keepPlanEdits('bracket')
    await opened()
    act(() => {
      expect(draftOf('bracket').discard()).not.toBeNull()
    })
    expect(doneOf('bracket')).toEqual([])
    expect(draftOf('bracket').unsaved).toBe(false)
  })

  it('takes the plan as it is now where an Apply is refused as stale, and applies on it', async () => {
    const STALE = new ApiError('Changed.', 409, { error: 'stale_plan' })
    saves.mockRejectedValueOnce(STALE).mockImplementation(async (_partId, sent) => ({
      ...draft,
      ...sent,
      changed: true,
      stage: 'review',
    }))
    keepPlanEdits('bracket')
    await opened()
    act(() => {
      draftOf('bracket').editInputs(INPUTS)
    })
    reads.mockResolvedValue({ ...draft, version: 2 })
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({ kind: 'refused', reason: CHANGED_ELSEWHERE })
    // Taken at once: there is no model to wait for.
    const { state } = draftOf('bracket')
    expect(state.state === 'ready' ? state.draft.version : null).toBe(2)
    expect(doneOf('bracket')).toEqual([7])
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(saves.mock.calls[1]![1]).toMatchObject({ version: 2, inputs: INPUTS })
    expect(result).toMatchObject({ kind: 'applied' })
  })

  it('goes in an assembly’s Apply with its inputs, its plan edits held back and said so', async () => {
    appliesAll()
    const BOLT_FAILED = {
      ...BOLT,
      state: { kind: 'analysis_failed', error: 'Bad file' },
    } as unknown as PartSummary
    keepPlanEdits('bolt')
    render(shell('bracket', { parts: [BRACKET, BOLT_FAILED] }))
    await ready('bracket')
    await waitFor(() => expect(entryOf('bolt').inputs.load.state).toBe('error'))
    await waitFor(() => expect(draftOf('bolt').unsaved).toBe(true))
    act(() => {
      draftOf('bolt').editInputs(INPUTS)
    })
    addSetup('bracket', 'a')
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({
      kind: 'applied',
      stage: 'review',
      notes: ['bolt’s plan edits wait for its model.'],
    })
    const sent = together.mock.calls[0]![1]
    expect(sent.map((each) => each.partId)).toEqual(['bracket', 'bolt'])
    expect(sent[1]).toMatchObject({ done: [], inputs: INPUTS })
    expect(doneOf('bolt')).toEqual([7])
    expect(draftOf('bolt').unsaved).toBe(true)
  })
})

describe('what an assembly’s Apply checks of the parts not open', () => {
  it('holds back a locked part’s edits, sending the rest, and says so', async () => {
    appliesAll()
    // Toolpath reading its model again, nothing planned: it can't be changed now.
    const BOLT_LOCKED = {
      ...BOLT,
      planned: false,
      state: { kind: 'analyzing' },
    } as unknown as PartSummary
    writePlanEdits('bolt', {
      version: 1,
      intent: { setups: [], mayAddSetups: true, done: [7], doneKernel: 'k1' },
    })
    const view = render(shell('bracket', { parts: [BRACKET, BOLT] }))
    await ready('bracket')
    await ready('bolt')
    await waitFor(() => expect(draftOf('bolt').unsaved).toBe(true))
    view.rerender(shell('bracket', { parts: [BRACKET, BOLT_LOCKED] }))
    addSetup('bracket', 'a')
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({
      kind: 'applied',
      stage: 'review',
      notes: ['bolt can’t be changed now: its changes wait.'],
    })
    expect(together.mock.calls[0]![1].map((each) => each.partId)).toEqual(['bracket'])
    expect(draftOf('bolt').unsaved).toBe(true)
  })

  it('refuses it where a part’s page says its stock is wrong, naming the part', async () => {
    appliesAll()
    render(shell('bracket'))
    await ready('bracket')
    await ready('bolt')
    addSetup('bolt', 'b')
    addSetup('bracket', 'a')
    act(() => stub.store!.setApplyBlock('bolt', 'Fix the stock first'))
    let result: unknown
    await act(async () => {
      result = await draftOf('bracket').apply()
    })
    expect(result).toEqual({
      kind: 'refused',
      reason: 'bolt: Fix the stock first',
      partId: 'bolt',
    })
    expect(together).not.toHaveBeenCalled()
  })

  it('takes pins off features of invalid geometry in a part not open, saying what went', async () => {
    const PINNED: PlanDraft = {
      ...draft,
      setups: [threeAxisSetup('f1', UP, ['pocket'])],
    }
    reads.mockImplementation(async (partId) => (partId === 'bolt' ? PINNED : draft))
    sheets.mockImplementation((partId) =>
      relay('sheets', partId, async () => ({
        sheets: (partId === 'bolt' ? { pocket: { invalidGeometry: true } } : {}) as never,
      })),
    )
    render(shell('bracket'))
    await ready('bolt')
    await waitFor(() => expect(draftOf('bolt').unsaved).toBe(true))
    const { state } = draftOf('bolt')
    expect(state.state === 'ready' ? state.draft.setups[0]?.features : null).toEqual([])
    // Said for its page, all of it and by row: the 3 axis setup the pin was listed under.
    const unpinned = entryOf('bolt').unpinned
    expect(unpinned?.text).toMatch(/unpinned: invalid geometry$/)
    expect(unpinned?.folders).toEqual([{ id: 'f1', text: unpinned?.text }])
  })
})

describe('one Apply at a time across the assembly', () => {
  it('sends nothing for a second Apply while the first is on its way, from either part', async () => {
    let answer: () => void = () => undefined
    together.mockImplementation(
      async (_id, parts) =>
        new Promise((resolve) => {
          answer = () =>
            resolve({
              stage: 'review',
              parts: parts.map((each) => ({ ...draft, ...each, version: 2, changed: true })),
            })
        }),
    )
    render(shell('bracket'))
    await ready('bracket')
    await ready('bolt')
    addSetup('bracket', 'a')
    addSetup('bolt', 'b')
    let first: Promise<unknown> = Promise.resolve()
    act(() => {
      first = draftOf('bracket').apply()
    })
    await waitFor(() => expect(together).toHaveBeenCalledTimes(1))
    expect(stub.store!.applying()).toBe(true)
    let second: unknown
    await act(async () => {
      second = await draftOf('bolt').apply()
    })
    expect(second).toEqual({ kind: 'declined' })
    await act(async () => {
      answer()
      await first
    })
    expect(together).toHaveBeenCalledTimes(1)
    expect(stub.store!.applying()).toBe(false)
  })
})

describe('a part’s feature sheets', () => {
  it('are read again as the part is analyzed again, at the same directions version', async () => {
    const before = { ...BRACKET, analysisJobId: 'analysis-1' }
    const view = render(shell('bracket', { parts: [before], assembly: false }))
    await ready('bracket')
    await waitFor(() => expect(sheets).toHaveBeenCalledTimes(1))
    view.rerender(
      shell('bracket', { parts: [{ ...before, analysisJobId: 'analysis-2' }], assembly: false }),
    )
    await waitFor(() => expect(sheets).toHaveBeenCalledTimes(2))
  })
})
