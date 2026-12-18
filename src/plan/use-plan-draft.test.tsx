import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanDirection, PlanRules } from '@toolpath/plan'
import type { PlanDraft } from './plan-draft'
import { NO_DEFAULTS } from './part-rules'
import { setupIdsOf, threeAxisSetup } from './draft-test-support'
import {
  ApiError,
  applyAssemblyPlans,
  fetchPartReport,
  fetchPlanDraft,
  savePlanDraft,
} from '../api'
import { forgetPartReports, readPartReport, reportKeyOf } from '../estimate/part-reports'
import { readPlanEdits, writePlanEdits } from './plan-edits-storage'
import { engineRead, forgetEngineReads } from './read-queue'
import {
  applyKeptAssembly,
  applyKeptEdits,
  CHANGED_ELSEWHERE,
  usePlanDraft,
  type ApplyResult,
  type PlanAssembly,
} from './use-plan-draft'
import type * as ApiModule from '../api'

const APPLIED: ApplyResult = { kind: 'applied', stage: 'review' }
/** Parts by id, as an assembly's Apply gathers them. */
const heldParts = (ids: Array<string>) =>
  ids.map((id) => ({ id, analysisJobId: null, directionsVersion: 0 }))

/** Body 1 of the part's file, held as its stock. */
const BODY_STOCK = {
  policy: { mode: 'body', bodyIndex: 1, shapeIndex: 0 },
  profileId: null,
} as const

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

vi.mock('../api', async (original) => ({
  ApiError: (await original<typeof ApiModule>()).ApiError,
  fetchPlanDraft: vi.fn(async () => draft),
  savePlanDraft: vi.fn(async () => ({ ...draft, version: 2, changed: true })),
  fetchPartReport: vi.fn(async () => ({ kernelVersion: 'k9' })),
  applyAssemblyPlans: vi.fn(),
}))

/** A direction of its own for each setup a test adds. */
const facing = (id: string): PlanDirection =>
  id === 'a' ? { x: 0, y: 0, z: 1 } : id === 'b' ? { x: 0, y: 0, z: -1 } : { x: 1, y: 0, z: 0 }

/** A 3 axis setup `id`, its one frame `<id>-z` assigning `features`. */
const setup = (id: string, features: Array<string> = []) => threeAxisSetup(id, facing(id), features)

type Hook = { current: ReturnType<typeof usePlanDraft> }

/** The part the actions read: each feature's one face numbered as its tag is, `2f` face 2. */
const RULES: PlanRules = {
  kernel: 'k1',
  regionsOf: (tag) => [Number.parseInt(tag, 10)],
  defaults: NO_DEFAULTS,
}

const addSetup = (hook: Hook, id: string) =>
  hook.current.editPlan({
    kind: 'addSetup',
    direction: facing(id),
    id: id,
  })

const ignore = (hook: Hook, region: number) =>
  hook.current.editPlan({ kind: 'markDone', regions: [region] })

/** Pin a feature from setup `setupId`'s way: in a new setup of that id, where none faces it yet. */
const pin = (hook: Hook, tag: string, setupId: string) =>
  hook.current.editPlan({
    kind: 'assignFrom',
    tag,
    direction: facing(setupId),
    id: setupId,
  })

/** Pin a feature into setup `setupId`, which is there already. */
const pinInto = (hook: Hook, tag: string, setupId: string) =>
  hook.current.editPlan({
    kind: 'assignInto',
    tag,
    direction: facing(setupId),
    setupId,
  })

/** Hold the inputs `change` makes of the draft as drawn. */
const holdInputs = (
  hook: Hook,
  change: (latest: PlanDraft) => PlanDraft,
  options?: { coalesce?: string },
) => {
  const now = hook.current.state
  if (now.state === 'ready') {
    hook.current.editInputs(change(now.draft).inputs, options)
  }
}

const reads = vi.mocked(fetchPlanDraft)
const saves = vi.mocked(savePlanDraft)
const together = vi.mocked(applyAssemblyPlans)

type Props = { locked: boolean; kernel: string | null; closed?: boolean }
const open = async (locked = false, kernel = RULES.kernel, closed = false) => {
  const initialProps: Props = { locked, kernel, closed }
  const hook = renderHook(
    ({ locked, kernel, closed }: Props) =>
      usePlanDraft('part', locked, undefined, { ...RULES, kernel }, closed),
    { initialProps },
  )
  await waitFor(() => expect(hook.result.current.state.state).toBe('ready'))
  return hook
}
const setupIds = (hook: { current: ReturnType<typeof usePlanDraft> }) =>
  hook.current.state.state === 'ready' ? setupIdsOf(hook.current.state.draft.setups) : null

beforeEach(() => {
  reads.mockClear()
  reads.mockResolvedValue(draft)
  saves.mockClear()
  saves.mockResolvedValue({ ...draft, version: 2, changed: true, stage: 'review' })
  together.mockReset()
  vi.mocked(fetchPartReport).mockClear()
  forgetEngineReads()
  forgetPartReports()
})

describe('usePlanDraft', () => {
  it('builds each edit on the one before, even before the page draws it, and saves none', async () => {
    const { result } = await open()
    // Two edits in one handler, before a render: each builds on the one before.
    act(() => {
      addSetup(result, 'a')
      addSetup(result, 'b')
      ignore(result, 3)
    })
    expect(setupIds(result)).toEqual(['a', 'b'])
    expect(result.current.state.state === 'ready' && result.current.state.draft.done).toEqual([3])
    expect(result.current.unsaved).toBe(true)
    expect(result.current.saved?.setups).toEqual([])
    // Each is its own step back, and none reached the server.
    act(() => {
      result.current.undo()
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.state.state === 'ready' && result.current.state.draft.done).toEqual([])
    expect(setupIds(result)).toEqual(['a'])
    act(() => {
      result.current.redo()
    })
    expect(setupIds(result)).toEqual(['a', 'b'])
    expect(saves).not.toHaveBeenCalled()
  })

  it('applies the whole draft in one save against the version it was edited from', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    act(() => {
      ignore(result, 3)
    })
    let applied: ApplyResult | null = null
    await act(async () => {
      applied = await result.current.apply()
    })
    expect(applied).toEqual(APPLIED)
    expect(saves).toHaveBeenCalledTimes(1)
    expect(saves.mock.calls[0]?.[1]).toMatchObject({
      version: 1,
      done: [3],
      doneKernel: 'k1',
      kernelVersion: null,
    })
    expect(setupIdsOf(saves.mock.calls[0]?.[1].setups)).toEqual(['a'])
    // Applied: nothing held, the version moved, the stamps the server's, the history kept.
    expect(result.current.unsaved).toBe(false)
    expect(result.current.saved?.done).toEqual([3])
    const now = result.current.state
    expect(now.state === 'ready' && now.draft).toMatchObject({ version: 2, changed: true })
    expect(result.current.canUndo).toBe(true)
    act(() => {
      result.current.undo()
    })
    expect(result.current.unsaved).toBe(true)
    expect(result.current.state.state === 'ready' && result.current.state.draft.done).toEqual([])
  })

  it('sends one save for two applies asked together', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    let applied: Array<ApplyResult> = []
    await act(async () => {
      applied = await Promise.all([result.current.apply(), result.current.apply()])
    })
    expect(applied).toEqual([APPLIED, { kind: 'declined' }])
    expect(saves).toHaveBeenCalledTimes(1)
    expect(result.current.unsaved).toBe(false)
  })

  it('claims the apply before what it waits on, sending the draft as it then stands', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    let go: () => void = () => undefined
    const before = () => new Promise<void>((resolve) => (go = resolve))
    let first: Promise<ApplyResult> = Promise.resolve({ kind: 'declined' })
    act(() => {
      first = result.current.apply(before)
    })
    expect(result.current.applying).toBe(true)
    // Asked again while the first waits: nothing. An edit meanwhile goes with the first.
    await act(async () => {
      expect(await result.current.apply()).not.toEqual(APPLIED)
      addSetup(result, 'b')
      go()
      expect(await first).toEqual(APPLIED)
    })
    expect(saves).toHaveBeenCalledTimes(1)
    expect(setupIdsOf(saves.mock.calls[0]?.[1].setups)).toEqual(['a', 'b'])
    expect(result.current.applying).toBe(false)
  })

  it('applies nothing with nothing held, or while the plan can’t be changed', async () => {
    const { result, rerender } = await open()
    await act(async () => {
      expect(await result.current.apply()).not.toEqual(APPLIED)
    })
    act(() => {
      addSetup(result, 'a')
    })
    rerender({ locked: true, kernel: null })
    await act(async () => {
      expect(await result.current.apply()).not.toEqual(APPLIED)
    })
    expect(saves).not.toHaveBeenCalled()
    // Locked, what is held stays held, for once the plan can be changed again.
    expect(result.current.unsaved).toBe(true)
    expect(setupIds(result)).toEqual(['a'])
  })

  it('keeps the edits and moves to the plan’s new version when it changed elsewhere', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    saves.mockRejectedValueOnce(new ApiError('stale', 409, { error: 'stale_plan' }))
    reads.mockResolvedValueOnce({ ...draft, version: 4, done: [9], doneKernel: 'k1' })
    await act(async () => {
      expect(await result.current.apply()).toEqual({ kind: 'refused', reason: CHANGED_ELSEWHERE })
    })
    expect(result.current.saveError).toBe(CHANGED_ELSEWHERE)
    expect(result.current.unsaved).toBe(true)
    expect(setupIds(result)).toEqual(['a'])
    expect(result.current.saved?.done).toEqual([9])
    expect(result.current.canUndo).toBe(true)
    // Applied again, against the version the plan is at now.
    await act(async () => {
      expect(await result.current.apply()).toEqual(APPLIED)
    })
    expect(saves.mock.calls[1]?.[1].version).toBe(4)
    expect(result.current.saveError).toBeNull()
  })

  it('says the plan could not be read, where it changed elsewhere and the re-read fails', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    saves.mockRejectedValueOnce(new ApiError('stale', 409, { error: 'stale_plan' }))
    reads.mockRejectedValueOnce(new ApiError('Could not reach the server.', 0))
    await act(async () => {
      expect(await result.current.apply()).not.toEqual(APPLIED)
    })
    expect(result.current.saveError).toBe('Could not reach the server.')
    expect(result.current.unsaved).toBe(true)
    expect(result.current.saved?.setups).toEqual([])
  })

  it('shows a refusal only while the edits it was about are held', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    saves.mockRejectedValueOnce(new ApiError('Toolpath is planning this part.', 409))
    await act(async () => {
      await result.current.apply()
    })
    expect(result.current.saveError).toBe('Toolpath is planning this part.')
    // Undone back to the plan as applied: nothing held, so nothing to have been refused.
    act(() => {
      result.current.undo()
    })
    expect(result.current.unsaved).toBe(false)
    expect(result.current.saveError).toBeNull()
  })

  it('says why an apply was refused, and keeps the edits held', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    saves.mockRejectedValueOnce(
      new ApiError('Toolpath is planning this part.', 409, { error: 'updating' }),
    )
    await act(async () => {
      expect(await result.current.apply()).toEqual({
        kind: 'refused',
        reason: 'Toolpath is planning this part.',
      })
    })
    expect(result.current.saveError).toBe('Toolpath is planning this part.')
    expect(result.current.unsaved).toBe(true)
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('sends the setups, and says the server’s refusal of a setup’s machine, keeping the edits', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    const said =
      'A machine chosen for a can’t run that setup’s process type. Choose another machine or process type.'
    saves.mockRejectedValueOnce(
      new ApiError(said, 400, {
        error: 'machine_lacks_process',
        message: said,
        setups: [{ id: 'a', name: 'a' }],
      }),
    )
    await act(async () => {
      expect(await result.current.apply()).toEqual({ kind: 'refused', reason: said })
    })
    expect(setupIdsOf(saves.mock.calls[0]?.[1].setups)).toEqual(['a'])
    expect(result.current.saveError).toBe(said)
    expect(result.current.unsaved).toBe(true)
  })

  it('words a machine change refused, naming the machine and the process in its way', async () => {
    const indexed = { ...setup('s1'), name: 'On end', process: '3+2' as const }
    reads.mockResolvedValueOnce({ ...draft, setups: [indexed] })
    const { result } = await open()
    let done: ReturnType<Hook['current']['editPlan']> = null
    act(() => {
      done = result.current.editPlan(
        {
          kind: 'setMachine',
          setupId: indexed.id,
          machineProfileId: 'dmu',
          processes: ['3axis'],
        },
        { machine: 'DMU 50' },
      )
    })
    expect(done).toEqual({
      refused: 'DMU 50 can’t run 3+2. Change this setup’s process type first.',
    })
    expect(result.current.unsaved).toBe(false)
  })

  it('puts the plan back as applied on discard: one step, which undo takes back', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    act(() => {
      addSetup(result, 'b')
    })
    act(() => {
      result.current.discard()
    })
    expect(result.current.unsaved).toBe(false)
    expect(setupIds(result)).toEqual([])
    expect(result.current.canRedo).toBe(false)
    act(() => {
      result.current.undo()
    })
    expect(result.current.unsaved).toBe(true)
    expect(setupIds(result)).toEqual(['a', 'b'])
    expect(saves).not.toHaveBeenCalled()
  })

  it('reads the plan again on reload, keeping what is held here', async () => {
    const { result } = await open()
    reads.mockResolvedValueOnce({
      ...draft,
      version: 3,
      changed: true,
      done: [5],
      doneKernel: 'k1',
    })
    await act(async () => {
      await result.current.reload()
    })
    await waitFor(() => expect(result.current.saved?.done).toEqual([5]))
    // Nothing held: the draft follows the plan.
    expect(result.current.state.state === 'ready' && result.current.state.draft.done).toEqual([5])
    expect(result.current.unsaved).toBe(false)
    act(() => {
      addSetup(result, 'a')
    })
    reads.mockResolvedValueOnce({ ...draft, version: 4, done: [], doneKernel: null })
    await act(async () => {
      await result.current.reload()
    })
    await waitFor(() => expect(result.current.saved?.done).toEqual([]))
    // Held: the edits stay, made now to the newer version.
    expect(setupIds(result)).toEqual(['a'])
    expect(result.current.unsaved).toBe(true)
    expect(result.current.canUndo).toBe(true)
    await act(async () => {
      await result.current.apply()
    })
    expect(saves.mock.calls[0]?.[1].version).toBe(4)
  })

  it('takes no older plan than the one here: a read answered after an apply moved on', async () => {
    const { result } = await open()
    act(() => {
      addSetup(result, 'a')
    })
    let late: (plan: PlanDraft) => void = () => undefined
    reads.mockReturnValueOnce(new Promise<PlanDraft>((resolve) => (late = resolve)))
    saves.mockResolvedValueOnce({ ...draft, version: 6, stage: 'review' })
    act(() => {
      void result.current.reload()
    })
    await act(async () => {
      expect(await result.current.apply()).toEqual(APPLIED)
    })
    await act(async () => {
      late({ ...draft, version: 5, done: [9], doneKernel: 'k1' })
    })
    const now = result.current.state
    expect(now.state === 'ready' && now.draft.version).toBe(6)
    expect(result.current.saved?.done).toEqual([])
    expect(result.current.unsaved).toBe(false)
  })

  it('keeps unapplied edits for a reload, and lets them go once applied or discarded', async () => {
    const { result } = await open()
    vi.useFakeTimers()
    try {
      act(() => {
        addSetup(result, 'a')
      })
      expect(readPlanEdits('part')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(299)
      })
      expect(readPlanEdits('part')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(readPlanEdits('part')).toMatchObject({ version: 1 })
      expect(setupIdsOf(readPlanEdits('part')?.intent.setups)).toEqual(['a'])
      act(() => {
        result.current.discard()
      })
      expect(readPlanEdits('part')).toBeNull()
      act(() => {
        result.current.undo()
      })
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(readPlanEdits('part')).not.toBeNull()
      await act(async () => {
        await result.current.apply()
      })
      expect(readPlanEdits('part')).toBeNull()
    } finally {
      cleanup()
      vi.useRealTimers()
    }
  })

  it('restarts persistence after each edit and keeps only the latest draft', async () => {
    const { result, unmount } = await open()
    vi.useFakeTimers()
    try {
      act(() => {
        addSetup(result, 'a')
      })
      act(() => {
        vi.advanceTimersByTime(299)
      })
      expect(readPlanEdits('part')).toBeNull()
      act(() => {
        addSetup(result, 'b')
      })
      // The first edit's deadline passes without a write.
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(readPlanEdits('part')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(298)
      })
      expect(readPlanEdits('part')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(setupIdsOf(readPlanEdits('part')?.intent.setups)).toEqual(['a', 'b'])
    } finally {
      unmount()
      vi.useRealTimers()
    }
  })

  it('keeps the edits at once as the page goes away, or the part is left, within the moment', async () => {
    const { result, unmount } = await open()
    vi.useFakeTimers()
    try {
      act(() => {
        addSetup(result, 'a')
      })
      expect(readPlanEdits('part')).toBeNull()
      act(() => {
        window.dispatchEvent(new Event('pagehide'))
      })
      expect(setupIdsOf(readPlanEdits('part')?.intent.setups)).toEqual(['a'])
      act(() => {
        addSetup(result, 'b')
      })
      expect(setupIdsOf(readPlanEdits('part')?.intent.setups)).toEqual(['a'])
      unmount()
      expect(setupIdsOf(readPlanEdits('part')?.intent.setups)).toEqual(['a', 'b'])
    } finally {
      cleanup()
      vi.useRealTimers()
    }
  })

  it('writes nothing on going away once the edits were undone within the moment', async () => {
    const { result, unmount } = await open()
    vi.useFakeTimers()
    try {
      act(() => {
        addSetup(result, 'a')
      })
      act(() => {
        result.current.undo()
      })
      unmount()
      expect(readPlanEdits('part')).toBeNull()
    } finally {
      cleanup()
      vi.useRealTimers()
    }
  })

  it('restores edits kept for the version read, as held edits with nothing to undo', async () => {
    writePlanEdits('part', {
      version: 1,
      intent: { setups: [setup('kept')], mayAddSetups: true, done: [2], doneKernel: 'k1' },
    })
    const { result } = await open()
    expect(setupIds(result)).toEqual(['kept'])
    expect(result.current.unsaved).toBe(true)
    expect(result.current.saved?.setups).toEqual([])
    expect(result.current.canUndo).toBe(false)
    act(() => {
      result.current.discard()
    })
    expect(result.current.unsaved).toBe(false)
  })

  it('restores kept edits while Toolpath works on the part, but not on a closed revision', async () => {
    const kept = {
      version: 1,
      intent: { setups: [setup('kept')], mayAddSetups: true, done: [], doneKernel: null },
    }
    writePlanEdits('part', kept)
    const waiting = await open(true)
    expect(setupIds(waiting.result)).toEqual(['kept'])
    expect(waiting.result.current.unsaved).toBe(true)
    waiting.unmount()
    const closed = await open(true, null, true)
    expect(setupIds(closed.result)).toEqual([])
    expect(closed.result.current.unsaved).toBe(false)
    // Left where they are, neither restored nor let go — kept again, by the open page, with the
    // inputs it restored them with.
    expect(readPlanEdits('part')).toEqual({
      ...kept,
      intent: { ...kept.intent, inputs: draft.inputs, threads: [], holeSplits: [] },
    })
  })

  it('lets kept edits go, unread, where the plan has moved on since', async () => {
    writePlanEdits('part', {
      version: 1,
      intent: { setups: [setup('kept')], mayAddSetups: true, done: [], doneKernel: null },
    })
    reads.mockResolvedValueOnce({ ...draft, version: 2 })
    const { result } = await open()
    expect(setupIds(result)).toEqual([])
    expect(result.current.unsaved).toBe(false)
    expect(readPlanEdits('part')).toBeNull()
  })

  describe('the part’s inputs, held with the constraints', () => {
    const box = {
      mode: 'fixedBox' as const,
      dimensions: { x: 50, y: 40, z: 20 },
      position: 'offsetFromTop' as const,
    }
    const machine = (id: string) => (latest: PlanDraft) => ({
      ...latest,
      inputs: { ...latest.inputs, machineProfileId: id },
    })
    const stock = (x: number) => (latest: PlanDraft) => ({
      ...latest,
      inputs: {
        ...latest.inputs,
        stock: { policy: { ...box, dimensions: { ...box.dimensions, x } }, profileId: null },
      },
    })
    const inputsOf = (hook: { current: ReturnType<typeof usePlanDraft> }) =>
      hook.current.state.state === 'ready' ? hook.current.state.draft.inputs : null

    it('holds an input edit as unapplied, one step undo and redo walk with the constraints’', async () => {
      const { result } = await open()
      act(() => holdInputs(result, machine('mill')))
      expect(result.current.unsaved).toBe(true)
      act(() => {
        addSetup(result, 'a')
      })
      // A constraint edit keeps the inputs held.
      expect(inputsOf(result)?.machineProfileId).toBe('mill')
      act(() => {
        result.current.undo()
      })
      expect(setupIds(result)).toEqual([])
      expect(inputsOf(result)?.machineProfileId).toBe('mill')
      act(() => {
        result.current.undo()
      })
      expect(inputsOf(result)).toEqual(draft.inputs)
      expect(result.current.unsaved).toBe(false)
      act(() => {
        result.current.redo()
      })
      expect(inputsOf(result)?.machineProfileId).toBe('mill')
      expect(saves).not.toHaveBeenCalled()
    })

    it('joins the changes of one stock editing session into one step', async () => {
      const { result } = await open()
      act(() => holdInputs(result, machine('mill')))
      act(() => holdInputs(result, stock(60), { coalesce: 'stock-1' }))
      act(() => holdInputs(result, stock(70), { coalesce: 'stock-1' }))
      expect(inputsOf(result)?.stock.policy).toMatchObject({ dimensions: { x: 70 } })
      // The session is one step: undone, the machine edit is what is left.
      act(() => {
        result.current.undo()
      })
      expect(inputsOf(result)).toMatchObject({
        machineProfileId: 'mill',
        stock: draft.inputs.stock,
      })
      act(() => {
        result.current.redo()
      })
      // Another session is another step.
      act(() => holdInputs(result, stock(80), { coalesce: 'stock-2' }))
      act(() => {
        result.current.undo()
      })
      expect(inputsOf(result)?.stock.policy).toMatchObject({ dimensions: { x: 70 } })
    })

    it('takes the step off where a session goes back to where it started', async () => {
      const { result } = await open()
      act(() => holdInputs(result, stock(60), { coalesce: 'stock-1' }))
      act(() =>
        holdInputs(result, (latest) => ({ ...latest, inputs: draft.inputs }), {
          coalesce: 'stock-1',
        }),
      )
      expect(result.current.unsaved).toBe(false)
      expect(result.current.canUndo).toBe(false)
      act(() => holdInputs(result, stock(70), { coalesce: 'stock-1' }))
      expect(result.current.canUndo).toBe(true)
    })

    it('puts the inputs back as applied on discard', async () => {
      const { result } = await open()
      act(() => holdInputs(result, machine('mill')))
      act(() => {
        result.current.discard()
      })
      expect(inputsOf(result)).toEqual(draft.inputs)
      expect(result.current.unsaved).toBe(false)
    })

    it('sends the inputs with the constraints on Apply', async () => {
      const { result } = await open()
      act(() => holdInputs(result, machine('mill')))
      await act(async () => {
        expect(await result.current.apply()).toEqual(APPLIED)
      })
      expect(saves.mock.calls[0]?.[1]).toMatchObject({
        inputs: { ...draft.inputs, machineProfileId: 'mill' },
        version: 1,
      })
      expect(result.current.unsaved).toBe(false)
      expect(result.current.saved?.inputs.machineProfileId).toBe('mill')
    })

    it('keeps held inputs through a reload, and follows the server’s where none are held', async () => {
      const { result } = await open()
      const moved = { ...draft, version: 2, inputs: { ...draft.inputs, materialId: 'steel' } }
      reads.mockResolvedValueOnce(moved)
      act(() => {
        void result.current.reload()
      })
      await waitFor(() => expect(result.current.saved?.inputs.materialId).toBe('steel'))
      expect(inputsOf(result)?.materialId).toBe('steel')
      act(() => holdInputs(result, machine('mill')))
      reads.mockResolvedValueOnce({ ...moved, version: 3 })
      act(() => {
        void result.current.reload()
      })
      await waitFor(() =>
        expect(result.current.state.state === 'ready' && result.current.state.draft.version).toBe(
          3,
        ),
      )
      expect(inputsOf(result)).toMatchObject({ materialId: 'steel', machineProfileId: 'mill' })
    })

    it('takes another tab’s inputs under held edits that did not change them', async () => {
      const { result } = await open()
      act(() => {
        addSetup(result, 'a')
      })
      act(() => holdInputs(result, stock(60)))
      // Another tab applied a machine and a stock; only the stock was edited here.
      const elsewhere = {
        ...draft,
        version: 2,
        inputs: {
          ...draft.inputs,
          machineProfileId: 'lathe',
          stock: { policy: null, profileId: 'flat' },
        },
      }
      saves.mockRejectedValueOnce(new ApiError('Changed.', 409, { error: 'stale_plan' }))
      reads.mockResolvedValueOnce(elsewhere)
      await act(async () => {
        expect(await result.current.apply()).not.toEqual(APPLIED)
      })
      expect(setupIds(result)).toEqual(['a'])
      expect(inputsOf(result)?.machineProfileId).toBe('lathe')
      expect(inputsOf(result)?.stock.policy).toMatchObject({ dimensions: { x: 60 } })
    })

    it('starts a new stock step after an Apply, though the editor stays open', async () => {
      const { result } = await open()
      act(() => holdInputs(result, stock(60), { coalesce: 'stock-1' }))
      await act(async () => {
        expect(await result.current.apply()).toEqual(APPLIED)
      })
      act(() => holdInputs(result, stock(70), { coalesce: 'stock-1' }))
      act(() => {
        result.current.undo()
      })
      expect(inputsOf(result)?.stock.policy).toMatchObject({ dimensions: { x: 60 } })
    })

    it('keeps held inputs when the plan changed elsewhere', async () => {
      const { result } = await open()
      act(() => holdInputs(result, machine('mill')))
      saves.mockRejectedValueOnce(new ApiError('Changed.', 409, { error: 'stale_plan' }))
      reads.mockResolvedValueOnce({ ...draft, version: 2 })
      await act(async () => {
        expect(await result.current.apply()).not.toEqual(APPLIED)
      })
      expect(result.current.saveError).toBe(CHANGED_ELSEWHERE)
      expect(inputsOf(result)?.machineProfileId).toBe('mill')
      expect(result.current.unsaved).toBe(true)
    })

    it('says which input an Apply was refused for, keeping the edits', async () => {
      const { result } = await open()
      act(() => holdInputs(result, machine('mill')))
      saves.mockRejectedValueOnce(
        new ApiError('Choose the machine.', 400, { error: 'missing_machine', field: 'machine' }),
      )
      await act(async () => {
        expect(await result.current.apply()).not.toEqual(APPLIED)
      })
      expect(result.current.saveError).toBe('Choose the machine.')
      expect(result.current.refusedField).toBe('machine')
      expect(result.current.unsaved).toBe(true)
      act(() => {
        result.current.discard()
      })
      expect(result.current.refusedField).toBeNull()
    })
  })

  it('names the plan’s kernel on an apply that pins features before any was recorded', async () => {
    const { result } = await open(false, 'k2')
    // A folder with nothing pinned names no kernel: there are no tags to be anyone's.
    act(() => {
      addSetup(result, 'a')
    })
    await act(async () => {
      await result.current.apply()
    })
    expect(saves.mock.calls[0]?.[1].kernelVersion).toBeNull()
    act(() => {
      pinInto(result, '1f', 'a')
    })
    await act(async () => {
      await result.current.apply()
    })
    expect(saves.mock.calls[1]?.[1].kernelVersion).toBe('k2')
  })

  it('keeps the kernel an apply recorded, though the page’s has moved on', async () => {
    saves.mockResolvedValueOnce({ ...draft, version: 2, kernelVersion: 'k1', stage: 'review' })
    const { result, rerender } = await open(false, 'k1')
    act(() => {
      pin(result, '1f', 'a')
    })
    await act(async () => {
      await result.current.apply()
    })
    expect(saves.mock.calls[0]?.[1].kernelVersion).toBe('k1')
    rerender({ locked: false, kernel: 'k2' })
    act(() => {
      pinInto(result, '2f', 'a')
    })
    await act(async () => {
      await result.current.apply()
    })
    expect(saves.mock.calls[1]?.[1].kernelVersion).toBe('k1')
  })
})

describe('the plan brought back from Review Plan, untouched: a look', () => {
  type LookProps = { locked: boolean; rules: PlanRules | null }
  /** The plan, its setup `a` pinning `2f`, brought back as the page moves back from Review Plan. */
  const lookAt = async () => {
    const initialProps: LookProps = { locked: false, rules: RULES }
    const hook = renderHook(
      ({ locked, rules }: LookProps) => usePlanDraft('part', locked, undefined, rules),
      { initialProps },
    )
    await waitFor(() => expect(hook.result.current.state.state).toBe('ready'))
    act(() => {
      hook.result.current.editPlan(
        { kind: 'assignFrom', tag: '2f', direction: facing('a'), id: 'a' },
        { reviewed: true },
      )
    })
    expect(setupIds(hook.result)).toEqual(['a'])
    expect(hook.result.current.toApply).toBe(false)
    expect(hook.result.current.unsaved).toBe(true)
    return hook
  }
  /** The plan as saved, nothing held, and no step back to take. */
  const expectSaved = (hook: Hook) => {
    expect(hook.current.unsaved).toBe(false)
    expect(hook.current.toApply).toBe(false)
    expect(setupIds(hook)).toEqual([])
    expect(hook.current.canUndo).toBe(false)
  }
  /** Gone as if it had never come: the plan as saved, and no step either way. */
  const expectGone = (hook: Hook) => {
    expectSaved(hook)
    expect(hook.current.canRedo).toBe(false)
  }

  it('goes on Discard as if it had never come: no step for Undo', async () => {
    const { result } = await lookAt()
    act(() => {
      result.current.discard()
    })
    expectGone(result)
  })

  it('goes on Discard while the part is still being read, nothing coming back as its rules arrive', async () => {
    const { result, rerender } = await lookAt()
    rerender({ locked: false, rules: null })
    act(() => {
      result.current.discard()
    })
    expectGone(result)
    rerender({ locked: false, rules: RULES })
    expectGone(result)
  })

  it('goes on Discard while the plan can’t be changed', async () => {
    const { result, rerender } = await lookAt()
    rerender({ locked: true, rules: RULES })
    act(() => {
      result.current.discard()
    })
    rerender({ locked: false, rules: RULES })
    expectGone(result)
  })

  it('is not brought over edits held: they stay as they are', async () => {
    const { result } = await open()
    act(() => {
      ignore(result, 3)
    })
    act(() => {
      expect(
        result.current.editPlan(
          { kind: 'assignFrom', tag: '2f', direction: facing('a'), id: 'a' },
          { reviewed: true },
        ),
      ).toBeNull()
    })
    expect(setupIds(result)).toEqual([])
    expect(result.current.state.state === 'ready' && result.current.state.draft.done).toEqual([3])
    expect(result.current.toApply).toBe(true)
  })

  it('goes first as an input changes: the input held alone, Undo back to the plan as saved', async () => {
    const { result } = await lookAt()
    act(() =>
      holdInputs(result, (latest) => ({
        ...latest,
        inputs: { ...latest.inputs, materialId: 'm1' },
      })),
    )
    expect(setupIds(result)).toEqual([])
    expect(result.current.toApply).toBe(true)
    act(() => {
      result.current.undo()
    })
    expectSaved(result)
    act(() => {
      result.current.redo()
    })
    await act(async () => {
      await result.current.apply()
    })
    expect(saves.mock.calls[0]?.[1]).toMatchObject({ setups: [], inputs: { materialId: 'm1' } })
  })

  it('stays one through a change the page makes by itself, in the same step', async () => {
    const { result } = await lookAt()
    act(() => {
      result.current.editPlan(
        { kind: 'remove', ids: [], features: [{ setupId: 'a', tag: '2f' }] },
        { automatic: true },
      )
    })
    expect(result.current.toApply).toBe(false)
    expect(result.current.unsaved).toBe(true)
    act(() => {
      result.current.undo()
    })
    expectSaved(result)
    act(() => {
      result.current.redo()
    })
    expect(setupIds(result)).toEqual(['a'])
    expect(result.current.toApply).toBe(false)
  })

  it('is the person’s once they edit it, and stays theirs through Undo of that edit', async () => {
    const { result } = await lookAt()
    act(() => {
      ignore(result, 3)
    })
    expect(result.current.toApply).toBe(true)
    act(() => {
      result.current.undo()
    })
    expect(setupIds(result)).toEqual(['a'])
    expect(result.current.toApply).toBe(true)
  })
})

describe('applyKeptEdits', () => {
  const no = async () => false
  const KEPT = { id: 'kept', analysisJobId: null, directionsVersion: 0 }
  const held = { setups: [], mayAddSetups: true, done: [5], doneKernel: 'k1' }
  const inputs = { ...draft.inputs, materialId: 'm2' }

  beforeEach(() => localStorage.clear())

  it('restores them onto the plan as saved and applies them, as the page would, then lets them go', async () => {
    writePlanEdits('kept', { version: 1, intent: { ...held, inputs } })
    expect(await applyKeptEdits(KEPT, no)).toEqual(APPLIED)
    expect(saves).toHaveBeenCalledWith(
      'kept',
      { ...held, inputs, threads: [], holeSplits: [], version: 1, kernelVersion: null },
      { unsend: false },
    )
    expect(readPlanEdits('kept')).toBeNull()
  })

  it('sends edits kept before inputs were held with the plan’s own inputs', async () => {
    writePlanEdits('kept', { version: 1, intent: held })
    expect(await applyKeptEdits(KEPT, no)).toEqual(APPLIED)
    expect(saves.mock.calls[0]?.[1].inputs).toEqual(draft.inputs)
  })

  it('names the report’s kernel for pins made before any was recorded', async () => {
    writePlanEdits('kept', { version: 1, intent: { ...held, setups: [setup('s1', ['f1'])] } })
    await applyKeptEdits(KEPT, no)
    expect(vi.mocked(fetchPartReport)).toHaveBeenCalledWith('kept', expect.any(AbortSignal))
    expect(saves.mock.calls[0]?.[1].kernelVersion).toBe('k9')
  })

  it('reads the kernel through the host’s read already asked for, before the reads ahead', async () => {
    writePlanEdits('kept', { version: 1, intent: { ...held, setups: [setup('s1', ['f1'])] } })
    // Every place in the queue taken, one let go below; another part's read waiting first.
    let free: () => void = () => undefined
    void engineRead(() => new Promise<void>((resolve) => (free = resolve)))
    void engineRead(() => new Promise(() => undefined))
    void engineRead(() => new Promise(() => undefined))
    const served: Array<string> = []
    void engineRead(async () => {
      served.push('ahead')
    })
    vi.mocked(fetchPartReport).mockImplementationOnce(async (partId) => {
      served.push(partId)
      return { kernelVersion: 'k9' }
    })
    // The part's host has asked for its report, waiting its turn behind the other.
    void readPartReport('kept', reportKeyOf(KEPT))
    const applying = applyKeptEdits(KEPT, no)
    // The Apply has asked for the kernel before a place comes free.
    await new Promise((resolve) => setTimeout(resolve, 0))
    free()
    expect(await applying).toEqual(APPLIED)
    // Served first, the read ahead after it.
    expect(served).toEqual(['kept', 'ahead'])
    expect(vi.mocked(fetchPartReport)).toHaveBeenCalledTimes(1)
    expect(saves.mock.calls[0]?.[1].kernelVersion).toBe('k9')
  })

  it('is nothing — no save — with none kept, kept on another version, or the plan as saved', async () => {
    expect(await applyKeptEdits(KEPT, no)).toBeNull()
    expect(reads).not.toHaveBeenCalled()
    writePlanEdits('kept', { version: 7, intent: held })
    expect(await applyKeptEdits(KEPT, no)).toBeNull()
    writePlanEdits('kept', {
      version: 1,
      intent: { setups: [], mayAddSetups: true, done: [], doneKernel: null },
    })
    expect(await applyKeptEdits(KEPT, no)).toBeNull()
    expect(saves).not.toHaveBeenCalled()
    expect(readPlanEdits('kept')).toBeNull()
  })

  it('keeps them, as asked, where unsending is put away', async () => {
    writePlanEdits('kept', { version: 1, intent: held })
    saves.mockRejectedValueOnce(new ApiError('sent', 409, { error: 'would_unsend' }))
    const ask = vi.fn(no)
    expect(await applyKeptEdits(KEPT, ask)).toEqual({ kind: 'declined' })
    expect(ask).toHaveBeenCalled()
    expect(readPlanEdits('kept')).not.toBeNull()
  })

  it('keeps them on the plan as it is now where it changed elsewhere, saying so', async () => {
    writePlanEdits('kept', { version: 1, intent: { ...held, inputs } })
    saves.mockRejectedValueOnce(new ApiError('stale', 409, { error: 'stale_plan' }))
    reads
      .mockResolvedValueOnce(draft)
      .mockResolvedValueOnce({ ...draft, version: 4, inputs: { ...draft.inputs, toolCrib: [] } })
    expect(await applyKeptEdits(KEPT, no)).toEqual({
      kind: 'refused',
      reason: CHANGED_ELSEWHERE,
    })
    expect(readPlanEdits('kept')).toEqual({
      version: 4,
      intent: { ...held, inputs, threads: [], holeSplits: [] },
    })
  })

  it('keeps them on the plan as it is now, taking an input changed elsewhere and keeping their own', async () => {
    // Held here: another material. Applied elsewhere since: another machine.
    writePlanEdits('kept', { version: 1, intent: { ...held, inputs } })
    saves.mockRejectedValueOnce(new ApiError('stale', 409, { error: 'stale_plan' }))
    const now = { ...draft, version: 4, inputs: { ...draft.inputs, machineProfileId: 'mill-2' } }
    reads.mockResolvedValueOnce(draft).mockResolvedValueOnce(now)
    expect(await applyKeptEdits(KEPT, no)).toEqual({
      kind: 'refused',
      reason: CHANGED_ELSEWHERE,
    })
    expect(readPlanEdits('kept')).toEqual({
      version: 4,
      intent: {
        ...held,
        threads: [],
        holeSplits: [],
        inputs: { ...draft.inputs, materialId: 'm2', machineProfileId: 'mill-2' },
      },
    })
  })

  it('keeps them where refused, with why', async () => {
    writePlanEdits('kept', { version: 1, intent: held })
    saves.mockRejectedValueOnce(new ApiError('Pick a stock.', 400, { field: 'stock' }))
    expect(await applyKeptEdits(KEPT, no)).toEqual({ kind: 'refused', reason: 'Pick a stock.' })
    expect(readPlanEdits('kept')).not.toBeNull()
  })
})

describe('a split assembly’s Apply', () => {
  const ASSEMBLY: PlanAssembly = { id: 'frame', others: heldParts(['bolt', 'spacer']) }
  const keptHeld = { setups: [], mayAddSetups: true, done: [7], doneKernel: 'k1' }
  /** The assembly's Apply answers each part sent as saved at version 2. */
  const appliesAll = (blocked?: { partId: string; message: string }) =>
    together.mockImplementation(async (_id, parts) => ({
      stage: blocked ? 'setup' : 'review',
      parts: parts.map((each) => ({ ...draft, ...each, version: 2, changed: true })),
      ...(blocked ? { blocked } : {}),
    }))
  const openPart = async (partId: string, assembly: PlanAssembly | null = ASSEMBLY) => {
    const hook = renderHook(() =>
      usePlanDraft(partId, false, async () => true, undefined, false, assembly),
    )
    await waitFor(() => expect(hook.result.current.state.state).toBe('ready'))
    return hook
  }
  const applyNow = async (hook: Hook) => {
    let result: ApplyResult | undefined
    await act(async () => {
      result = await hook.current.apply()
    })
    return result
  }

  beforeEach(() => localStorage.clear())

  it('keeps a part’s held edits across a switch to another part and back', async () => {
    const first = await openPart('bracket')
    act(() => {
      addSetup(first.result, 'a')
    })
    // Left within the moment: kept as the page goes, for the part's page to restore.
    first.unmount()
    const other = await openPart('bolt')
    expect(setupIds(other.result)).toEqual([])
    other.unmount()
    const back = await openPart('bracket')
    expect(setupIds(back.result)).toEqual(['a'])
    expect(back.result.current.unsaved).toBe(true)
    back.unmount()
  })

  it('sends this part’s edits and those kept for the others in one write, letting them all go', async () => {
    appliesAll()
    writePlanEdits('bolt', { version: 1, intent: keptHeld })
    const { result, unmount } = await openPart('bracket')
    act(() => {
      addSetup(result, 'a')
    })
    expect(await applyNow(result)).toEqual({ kind: 'applied', stage: 'review' })
    expect(saves).not.toHaveBeenCalled()
    expect(together).toHaveBeenCalledOnce()
    const [id, parts, options] = together.mock.calls[0]!
    expect(id).toBe('frame')
    expect(parts.map((each) => each.partId)).toEqual(['bracket', 'bolt'])
    expect(parts[1]).toMatchObject({ ...keptHeld, inputs: draft.inputs, version: 1 })
    expect(options).toEqual({ unsend: false })
    expect(result.current.unsaved).toBe(false)
    expect(readPlanEdits('bolt')).toBeNull()
    expect(readPlanEdits('bracket')).toBeNull()
    unmount()
  })

  it('applies the others’ kept edits with none held here', async () => {
    appliesAll()
    writePlanEdits('spacer', { version: 1, intent: keptHeld })
    const { result, unmount } = await openPart('bracket')
    expect(await applyNow(result)).toEqual({ kind: 'applied', stage: 'review' })
    expect(together.mock.calls[0]![1].map((each) => each.partId)).toEqual(['spacer'])
    unmount()
  })

  it('is nothing with none held anywhere', async () => {
    const { result, unmount } = await openPart('bracket')
    expect(await applyNow(result)).toEqual({ kind: 'declined' })
    expect(together).not.toHaveBeenCalled()
    unmount()
  })

  it('asks about unsending once for every part, and sends again saying yes', async () => {
    writePlanEdits('bolt', { version: 1, intent: keptHeld })
    together.mockRejectedValueOnce(new ApiError('Sent.', 409, { error: 'would_unsend' }))
    appliesAll()
    const ask = vi.fn(async () => true)
    const hook = renderHook(() => usePlanDraft('bracket', false, ask, undefined, false, ASSEMBLY))
    await waitFor(() => expect(hook.result.current.state.state).toBe('ready'))
    act(() => {
      addSetup(hook.result, 'a')
    })
    expect(await applyNow(hook.result)).toMatchObject({ kind: 'applied' })
    expect(ask).toHaveBeenCalledOnce()
    expect(together.mock.calls.map(([, , options]) => options)).toEqual([
      { unsend: false },
      { unsend: true },
    ])
    hook.unmount()
  })

  it('says so where another part kept the assembly in Plan Part, the edits applied', async () => {
    const blocked = { partId: 'spacer', message: 'Spacer: Toolpath let this part go.' }
    appliesAll(blocked)
    const { result, unmount } = await openPart('bracket')
    act(() => {
      addSetup(result, 'a')
    })
    expect(await applyNow(result)).toEqual({ kind: 'applied', stage: 'setup', blocked })
    expect(result.current.unsaved).toBe(false)
    unmount()
  })

  it('keeps every part’s edits where refused, naming the part, its input opened only here', async () => {
    writePlanEdits('bolt', { version: 1, intent: keptHeld })
    together.mockRejectedValueOnce(
      new ApiError('Bolt: Pick a stock.', 400, { field: 'stock', partId: 'bolt' }),
    )
    const { result, unmount } = await openPart('bracket')
    act(() => {
      addSetup(result, 'a')
    })
    expect(await applyNow(result)).toEqual({
      kind: 'refused',
      reason: 'Bolt: Pick a stock.',
      partId: 'bolt',
    })
    expect(result.current.saveError).toBe('Bolt: Pick a stock.')
    expect(result.current.refusedField).toBeNull()
    expect(result.current.unsaved).toBe(true)
    expect(readPlanEdits('bolt')).not.toBeNull()
    unmount()
  })

  it('keeps another part’s edits on its plan as it is now, where it changed elsewhere', async () => {
    writePlanEdits('bolt', { version: 1, intent: keptHeld })
    together.mockRejectedValueOnce(
      new ApiError('Bolt: changed.', 409, { error: 'stale_plan', partId: 'bolt' }),
    )
    const { result, unmount } = await openPart('bracket')
    reads.mockResolvedValueOnce(draft).mockResolvedValueOnce({ ...draft, version: 5 })
    expect(await applyNow(result)).toMatchObject({ kind: 'refused', partId: 'bolt' })
    expect(readPlanEdits('bolt')).toMatchObject({ version: 5, intent: { done: [7] } })
    unmount()
  })

  it('holds a stock body as an edit, stockBodyHeld until the assembly’s Apply sends it', async () => {
    appliesAll()
    const { result, unmount } = await openPart('bracket')
    expect(result.current.stockBodyHeld).toBe(false)
    act(() =>
      holdInputs(result, (latest) => ({
        ...latest,
        inputs: { ...latest.inputs, stock: BODY_STOCK },
      })),
    )
    expect(result.current.unsaved).toBe(true)
    expect(result.current.stockBodyHeld).toBe(true)
    expect(await applyNow(result)).toEqual({ kind: 'applied', stage: 'review' })
    expect(together.mock.calls[0]![1]).toEqual([
      expect.objectContaining({
        partId: 'bracket',
        inputs: { ...draft.inputs, stock: BODY_STOCK },
        version: 1,
      }),
    ])
    expect(result.current.stockBodyHeld).toBe(false)
    expect(result.current.unsaved).toBe(false)
    unmount()
  })

  it('applies a part alone’s stock body by its own Apply', async () => {
    const { result, unmount } = await openPart('bracket', null)
    act(() =>
      holdInputs(result, (latest) => ({
        ...latest,
        inputs: { ...latest.inputs, stock: BODY_STOCK },
      })),
    )
    expect(result.current.stockBodyHeld).toBe(true)
    expect(await applyNow(result)).toEqual(APPLIED)
    expect(saves).toHaveBeenCalledOnce()
    expect(saves.mock.calls[0]![1]).toMatchObject({ inputs: { stock: BODY_STOCK } })
    unmount()
  })

  it('reads a policy held in place of the saved body as a stock body held', async () => {
    reads.mockResolvedValue({ ...draft, inputs: { ...draft.inputs, stock: BODY_STOCK } })
    const { result, unmount } = await openPart('bracket')
    expect(result.current.stockBodyHeld).toBe(false)
    const automatic = { policy: { mode: 'automaticFlatBar' }, profileId: 'flat' } as const
    act(() =>
      holdInputs(result, (latest) => ({
        ...latest,
        inputs: { ...latest.inputs, stock: automatic },
      })),
    )
    expect(result.current.stockBodyHeld).toBe(true)
    act(() => {
      result.current.undo()
    })
    expect(result.current.stockBodyHeld).toBe(false)
    unmount()
  })

  it('applies a part alone ×1 by its own Apply, as ever', async () => {
    const { result, unmount } = await openPart('bracket', null)
    act(() => {
      addSetup(result, 'a')
    })
    expect(await applyNow(result)).toEqual(APPLIED)
    expect(saves).toHaveBeenCalledOnce()
    expect(together).not.toHaveBeenCalled()
    unmount()
  })

  it('says a part alone’s blocked Apply too', async () => {
    const blocked = { partId: 'other', message: 'Other: refused.' }
    saves.mockResolvedValueOnce({ ...draft, version: 2, stage: 'setup', blocked })
    const { result, unmount } = await openPart('bracket', null)
    act(() => {
      addSetup(result, 'a')
    })
    expect(await applyNow(result)).toEqual({ kind: 'applied', stage: 'setup', blocked })
    unmount()
  })
})

describe('applyKeptAssembly', () => {
  beforeEach(() => localStorage.clear())
  const no = async () => false

  it('is nothing with none kept', async () => {
    expect(await applyKeptAssembly('frame', heldParts(['a', 'b']), no)).toBeNull()
    expect(together).not.toHaveBeenCalled()
  })

  it('applies every part’s kept edits in one write and lets them go', async () => {
    writePlanEdits('a', {
      version: 1,
      intent: { setups: [], mayAddSetups: true, done: [1], doneKernel: 'k1' },
    })
    writePlanEdits('b', {
      version: 1,
      intent: { setups: [], mayAddSetups: true, done: [2], doneKernel: 'k1' },
    })
    together.mockResolvedValueOnce({ stage: 'review', parts: [] })
    expect(await applyKeptAssembly('frame', heldParts(['a', 'b', 'c']), no)).toEqual(APPLIED)
    expect(together.mock.calls[0]![1].map((each) => each.partId)).toEqual(['a', 'b'])
    expect(readPlanEdits('a')).toBeNull()
    expect(readPlanEdits('b')).toBeNull()
  })

  it('sends a stock body kept for a part as its kept edits', async () => {
    const intent = {
      setups: draft.setups,
      mayAddSetups: draft.mayAddSetups,
      done: draft.done,
      doneKernel: draft.doneKernel,
      inputs: { ...draft.inputs, stock: BODY_STOCK },
    }
    writePlanEdits('b', { version: 1, intent })
    together.mockResolvedValueOnce({ stage: 'review', parts: [] })
    expect(await applyKeptAssembly('frame', heldParts(['a', 'b']), no)).toEqual(APPLIED)
    const [, parts] = together.mock.calls[0]!
    expect(parts).toEqual([
      { partId: 'b', ...intent, threads: [], holeSplits: [], version: 1, kernelVersion: null },
    ])
  })

  it('keeps them, naming the part, where refused', async () => {
    writePlanEdits('a', {
      version: 1,
      intent: { setups: [], mayAddSetups: true, done: [1], doneKernel: 'k1' },
    })
    together.mockRejectedValueOnce(new ApiError('A: no.', 400, { partId: 'a' }))
    expect(await applyKeptAssembly('frame', heldParts(['a']), no)).toEqual({
      kind: 'refused',
      reason: 'A: no.',
      partId: 'a',
    })
    expect(readPlanEdits('a')).not.toBeNull()
  })
})
