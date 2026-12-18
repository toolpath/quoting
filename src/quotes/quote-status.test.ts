import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  estimateWithoutTimes,
  fetchQuote,
  moveAssemblyStage,
  setAssemblyApproval,
  setQuoteStage,
  type PartSummary,
  type QuoteDetail,
} from '../api'
import type { PlanPageHandle } from '../plan/plan-page-bridge'
import type { ArtifactState, PartReview, PartStage, PartState } from '@toolpath/quoting'
import { hasPlanEdits } from '../plan/plan-edits-storage'
import { applyKeptAssembly, applyKeptEdits, type ApplyResult } from '../plan/use-plan-draft'
import {
  changeQuoteStatus,
  moveAssembly,
  movePart,
  PART_STAGE_LABELS,
  PlanNotApplied,
  stageOf,
} from './quote-status'
import type * as ApiModule from '../api'

vi.mock('../api', async (original) => ({
  ApiError: (await original<typeof ApiModule>()).ApiError,
  moveAssemblyStage: vi.fn(),
  estimateWithoutTimes: vi.fn(),
  fetchQuote: vi.fn(),
  setAssemblyApproval: vi.fn(),
  setQuoteStage: vi.fn(),
}))
vi.mock('../plan/plan-edits-storage', () => ({ hasPlanEdits: vi.fn(() => false) }))
vi.mock('../plan/use-plan-draft', () => ({
  applyKeptEdits: vi.fn(async () => null),
  applyKeptAssembly: vi.fn(async () => null),
}))

const read = vi.mocked(fetchQuote)
const approve = vi.mocked(setAssemblyApproval)
const moveStage = vi.mocked(moveAssemblyStage)
const withoutTimes = vi.mocked(estimateWithoutTimes)
const stage = vi.mocked(setQuoteStage)
const kept = vi.mocked(hasPlanEdits)
const applyKept = vi.mocked(applyKeptEdits)
const applyKeptTogether = vi.mocked(applyKeptAssembly)

/** Every write, in the order it was sent. */
let writes: Array<string>
beforeEach(() => {
  writes = []
  approve.mockReset().mockImplementation(async (id, approved) => {
    writes.push(`estimate ${id} ${String(approved)}`)
    return null
  })
  moveStage.mockReset().mockImplementation(async (id, to) => {
    writes.push(`stage ${id} ${to}`)
    return null
  })
  withoutTimes.mockReset().mockImplementation(async (id, source) => {
    writes.push(`without times ${id} ${source}`)
    return { estimate: id } as never
  })
  stage.mockReset().mockImplementation(async (_quoteId, to) => {
    writes.push(`stage ${to}`)
    return { saved: true }
  })
  read.mockReset()
  kept.mockReset().mockReturnValue(false)
  applyKept.mockReset().mockResolvedValue(null)
  applyKeptTogether.mockReset().mockResolvedValue(null)
})

// A part's assembly is named in capitals: the writes say which of the two each names.
type Stamps = Pick<
  PartSummary,
  'id' | 'assemblyId' | 'stage' | 'state' | 'estimate' | 'analysisJobId' | 'directionsVersion'
>
/** A priced part in a stage, its estimate of its inputs unless they were edited since. */
const at = (id: string, stage: PartStage, review: PartReview, edited = false): Stamps => ({
  id,
  assemblyId: id.toUpperCase(),
  analysisJobId: null,
  directionsVersion: 0,
  stage,
  state: { kind: 'priced', review, edited },
  estimate: edited ? 'not-requested' : 'available',
})
const inSetup = (id: string) => at(id, 'setup', 'new')
const inReview = (id: string) => at(id, 'review', 'new')
const inEstimate = (id: string) => at(id, 'estimate', 'confirmed')
const inQuote = (id: string) => at(id, 'quote', 'approved')
const stuck = (
  id: string,
  state: PartState,
  estimate: ArtifactState = 'not-requested',
  stage: PartStage = 'setup',
): Stamps => ({
  id,
  assemblyId: id.toUpperCase(),
  analysisJobId: null,
  directionsVersion: 0,
  stage,
  state,
  estimate,
})

const quoteWith = (parts: Array<Partial<PartSummary>>) =>
  ({ revision: { id: 'rev-2', number: 2 }, parts }) as unknown as QuoteDetail

describe('a part’s stage', () => {
  it('is the stage it was moved to', () => {
    expect(stageOf(inSetup('a'))).toBe('setup')
    expect(stageOf(inReview('a'))).toBe('review')
    expect(stageOf(inEstimate('a'))).toBe('estimate')
    expect(stageOf(inQuote('a'))).toBe('quote')
    expect(stageOf(stuck('a', { kind: 'planning' }))).toBe('setup')
    expect(PART_STAGE_LABELS).toEqual({
      setup: 'Plan Part',
      review: 'Review Plan',
      estimate: 'Estimate',
      quote: 'Quote',
    })
  })

  it('writes what each move is, forward and back: a stage set, or the approval', async () => {
    await movePart(inSetup('a'), 'review')
    await movePart(inReview('b'), 'estimate')
    await movePart(inEstimate('c'), 'quote')
    await movePart(inQuote('d'), 'estimate')
    await movePart(inEstimate('e'), 'review')
    await movePart(inReview('f'), 'setup')
    // Straight across: the stage set. Out of Quote, whichever way, the server takes the approval
    // back with it (and unsends only a sent revision), never the approval route.
    await movePart(inSetup('g'), 'estimate')
    await movePart(inQuote('h'), 'setup')
    await movePart(inEstimate('i'), 'setup')
    expect(await movePart(inQuote('j'), 'quote')).toBeNull()
    expect(writes).toEqual([
      'stage A review',
      'stage B estimate',
      'estimate C true',
      'stage D estimate',
      'stage E review',
      'stage F setup',
      'stage G estimate',
      'stage H setup',
      'stage I setup',
    ])
  })

  it('moves a changed plan to Estimate without sending anything, or asking', async () => {
    const askUnsend = vi.fn(async () => true)
    await movePart(at('a', 'review', 'new', true), 'estimate', { askUnsend })
    expect(writes).toEqual(['stage A estimate'])
    expect(askUnsend).not.toHaveBeenCalled()
  })

  it('skips to Quote in one write, approving an available estimate as it stands', async () => {
    await movePart(inSetup('a'), 'quote')
    await movePart(inReview('b'), 'quote')
    // The server moves the part to Quote as it approves: no separate stage write.
    expect(writes).toEqual(['estimate A true', 'estimate B true'])
  })

  it('moves into Quote with no estimate of the plan as it stands, the approval waiting', async () => {
    for (const part of [
      at('a', 'review', 'new', true),
      stuck('b', { kind: 'planning' }),
      stuck('c', { kind: 'updating' }, 'pending', 'estimate'),
      stuck('d', { kind: 'update_failed', error: 'x' }, 'failed', 'estimate'),
    ]) {
      await movePart(part, 'quote')
    }
    expect(writes).toEqual(['stage A quote', 'stage B quote', 'stage C quote', 'stage D quote'])
  })

  it('approves in place a part in Quote whose estimate landed since it moved there', async () => {
    await movePart(at('a', 'quote', 'confirmed'), 'quote')
    expect(writes).toEqual(['estimate A true'])
  })

  it('refuses to price a part whose model is unread, with why', async () => {
    await expect(movePart(stuck('a', { kind: 'analyzing' }), 'estimate')).rejects.toThrow(
      'The model is still being read.',
    )
    await expect(movePart(stuck('a', { kind: 'gone' }), 'review')).rejects.toThrow(
      'Try again first: Toolpath could not read the model.',
    )
    expect(writes).toEqual([])
  })

  it('says why the server refused an approval, and writes nothing else', async () => {
    const changed = new ApiError('The plan changed', 409, { error: 'plan_changed' })
    approve.mockRejectedValueOnce(changed)
    await expect(movePart(inReview('a'), 'quote')).rejects.toBe(changed)
    const locked = new ApiError('This revision is locked', 409, { error: 'locked' })
    approve.mockRejectedValueOnce(locked)
    await expect(movePart(inReview('a'), 'quote')).rejects.toBe(locked)
    expect(writes).toEqual([])
  })

  describe('a part stuck on its plan', () => {
    it('starts blank, unasked: it has no earlier times — from Plan Part or Review Plan', async () => {
      await movePart(stuck('a', { kind: 'planning' }), 'estimate')
      await movePart(
        stuck('b', { kind: 'plan_failed', error: 'x' }, 'failed', 'review'),
        'estimate',
      )
      expect(writes).toEqual(['without times a blank', 'without times b blank'])
    })

    it('moves a timed part on as it is: its estimate reads pending or failed in Estimate', async () => {
      await movePart(stuck('a', { kind: 'updating' }, 'pending', 'review'), 'estimate')
      await movePart(stuck('b', { kind: 'update_failed', error: 'x' }, 'failed'), 'estimate')
      expect(writes).toEqual(['stage A estimate', 'stage B estimate'])
    })
  })

  describe('with edits kept in the browser from a Plan page since closed', () => {
    it('applies them on to Review Plan — the server moves the part with them — asking as Apply asks', async () => {
      applyKept.mockResolvedValue({ kind: 'applied', stage: 'review' })
      const askUnsendPlan = vi.fn(async () => true)
      expect(await movePart(inSetup('a'), 'review', { askUnsendPlan })).toBeNull()
      expect(applyKept).toHaveBeenCalledWith(inSetup('a'), expect.any(Function))
      // The question asked is the Plan page's own.
      expect(await applyKept.mock.calls[0]?.[1]()).toBe(true)
      expect(askUnsendPlan).toHaveBeenCalled()
      expect(writes).toEqual([])
    })

    it('moves the stage alone where none are held, and nothing when unsending is put away', async () => {
      await movePart(inSetup('a'), 'review')
      expect(writes).toEqual(['stage A review'])
      applyKept.mockResolvedValue({ kind: 'declined' })
      expect(await movePart(inSetup('b'), 'review')).toBeNull()
      expect(writes).toEqual(['stage A review'])
    })

    it('keeps the part in Plan Part where they are refused, saying why', async () => {
      applyKept.mockResolvedValue({ kind: 'refused', reason: 'Pick a material.' })
      const moving = movePart(inSetup('a'), 'review')
      await expect(moving).rejects.toThrow(PlanNotApplied)
      await expect(moving).rejects.toThrow('Pick a material.')
      expect(writes).toEqual([])
    })

    it('moves nothing further forward off the Plan page, saying so, until they are applied or discarded', async () => {
      kept.mockReturnValue(true)
      for (const [part, to] of [
        [inSetup('a'), 'quote'],
        [inReview('a'), 'estimate'],
      ] as const) {
        await expect(movePart(part, to)).rejects.toThrow(
          'Apply or discard your plan changes first.',
        )
      }
      expect(kept).toHaveBeenCalledWith('a')
      expect(applyKept).not.toHaveBeenCalled()
      // Moves back, and moves past the Plan page, are not held up.
      await movePart(inReview('b'), 'setup')
      await movePart(inEstimate('c'), 'quote')
      await movePart(inEstimate('d'), 'setup')
      expect(writes).toEqual(['stage B setup', 'estimate C true', 'stage D setup'])
    })

    it('leaves it to the open page, which knows what is held', async () => {
      kept.mockReturnValue(true)
      const open = { partId: 'a', held: null, apply: null, beforeConfirm: vi.fn(async () => true) }
      await movePart(inReview('a'), 'estimate', { planPage: open })
      expect(kept).not.toHaveBeenCalled()
      expect(writes).toEqual(['stage A estimate'])
    })
  })

  describe('with the part’s Plan page open', () => {
    const page = (
      confirms: boolean,
      held: string | null = null,
      apply: (() => Promise<ApplyResult>) | null = null,
    ) =>
      ({
        partId: 'a',
        held,
        apply,
        beforeConfirm: vi.fn(async () => confirms),
      }) satisfies PlanPageHandle

    it('applies its held edits on to Review Plan, by its own Apply, the kept ones left to it', async () => {
      kept.mockReturnValue(true)
      const apply = vi.fn(async (): Promise<ApplyResult> => ({ kind: 'applied', stage: 'review' }))
      const open = page(true, 'Apply or discard your plan changes first.', apply)
      expect(await movePart(inSetup('a'), 'review', { planPage: open })).toBeNull()
      expect(apply).toHaveBeenCalledTimes(1)
      expect(applyKept).not.toHaveBeenCalled()
      expect(writes).toEqual([])
      // Refused there — a stock to fix — nothing moves, and why is said.
      apply.mockResolvedValue({ kind: 'refused', reason: 'Fix the stock first' })
      await expect(movePart(inSetup('a'), 'review', { planPage: open })).rejects.toThrow(
        'Fix the stock first',
      )
      expect(writes).toEqual([])
    })

    it('confirms through its checklist from Review Plan', async () => {
      const open = page(true)
      await movePart(inReview('a'), 'estimate', { planPage: open })
      expect(open.beforeConfirm).toHaveBeenCalled()
      expect(writes).toEqual(['stage A estimate'])
    })

    it('moves nothing, and says nothing, when the checklist is put away', async () => {
      expect(await movePart(inReview('a'), 'estimate', { planPage: page(false) })).toBeNull()
      expect(writes).toEqual([])
    })

    it('goes through the same checklist when skipping straight to Quote', async () => {
      expect(await movePart(inReview('a'), 'quote', { planPage: page(false) })).toBeNull()
      expect(writes).toEqual([])
      const open = page(true)
      await movePart(inReview('a'), 'quote', { planPage: open })
      expect(open.beforeConfirm).toHaveBeenCalled()
      expect(writes).toEqual(['estimate A true'])
    })

    it('asks nothing of the checklist from Plan Part, or going back', async () => {
      const open = page(false)
      await movePart(inSetup('a'), 'review', { planPage: open })
      await movePart(inSetup('a'), 'estimate', { planPage: open })
      await movePart(inReview('a'), 'setup', { planPage: open })
      expect(open.beforeConfirm).not.toHaveBeenCalled()
      expect(writes).toEqual(['stage A review', 'stage A estimate', 'stage A setup'])
    })

    it('moves nothing further forward while edits are unapplied, saying so', async () => {
      const open = page(true, 'Apply or discard your plan changes first.')
      await expect(movePart(inSetup('a'), 'estimate', { planPage: open })).rejects.toThrow(
        'Apply or discard your plan changes first.',
      )
      await expect(movePart(inReview('a'), 'estimate', { planPage: open })).rejects.toThrow(
        'Apply or discard your plan changes first.',
      )
      expect(open.beforeConfirm).not.toHaveBeenCalled()
      expect(writes).toEqual([])
    })
  })
})

describe('a split assembly’s stage', () => {
  /** Its parts, on assembly F: each counted as said, all in one stage. */
  const fixture = (...parts: Array<[Stamps, number]>) => {
    const members = parts.map(
      ([part, count]) =>
        ({
          ...part,
          assemblyId: 'F',
          plan: part.estimate,
          shapeCount: count,
          stockBodiesTaken: 0,
          countOverride: null,
          count,
        }) as unknown as PartSummary,
    )
    return { lead: members[0]!, parts: members }
  }
  const answers = (answer: boolean) => ({ askUnsend: vi.fn(async () => answer) })

  it('moves and approves at the assembly, in one write', async () => {
    await moveAssembly(fixture([inEstimate('a'), 1], [inEstimate('b'), 4]), 'quote')
    await moveAssembly(fixture([inEstimate('a'), 1], [inEstimate('b'), 4]), 'review')
    expect(writes).toEqual(['estimate F true', 'stage F review'])
  })

  it('refuses a move any part made refuses, naming why; a part counted 0 is not asked', async () => {
    const unread = stuck('b', { kind: 'analyzing' })
    await expect(moveAssembly(fixture([inSetup('a'), 1], [unread, 1]), 'estimate')).rejects.toThrow(
      'The model is still being read.',
    )
    await moveAssembly(fixture([inSetup('a'), 1], [unread, 0]), 'review')
    expect(writes).toEqual(['stage F review'])
  })

  it('estimates each part stuck on its plan without its times, the rest moving as they are', async () => {
    await moveAssembly(
      fixture(
        [stuck('a', { kind: 'planning' }), 1],
        [inSetup('b'), 2],
        [stuck('c', { kind: 'planning' }), 1],
      ),
      'estimate',
    )
    expect(writes).toEqual(['without times a blank', 'without times c blank'])
  })

  it('asks before unsending, and stops where the answer is no', async () => {
    withoutTimes.mockRejectedValueOnce(new ApiError('Sent.', 409, { error: 'would_unsend' }))
    const options = answers(false)
    await moveAssembly(
      fixture([stuck('a', { kind: 'planning' }), 1], [stuck('b', { kind: 'planning' }), 1]),
      'estimate',
      options,
    )
    expect(options.askUnsend).toHaveBeenCalledOnce()
    expect(withoutTimes).toHaveBeenCalledOnce()
  })

  describe('on to Review Plan with edits held', () => {
    const page = (partId: string, apply: () => Promise<ApplyResult>) =>
      ({
        partId,
        held: 'Apply or discard your plan changes first.',
        apply: vi.fn(apply),
        beforeConfirm: vi.fn(async () => true),
      }) satisfies PlanPageHandle

    it('applies those kept in the browser in the assembly’s one Apply, which moves it on', async () => {
      applyKeptTogether.mockResolvedValueOnce({ kind: 'applied', stage: 'review' })
      const askUnsendPlan = vi.fn(async () => true)
      await moveAssembly(fixture([inSetup('a'), 1], [inSetup('b'), 2]), 'review', {
        askUnsendPlan,
      })
      expect(applyKeptTogether).toHaveBeenCalledWith(
        'F',
        [expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' })],
        expect.any(Function),
      )
      await applyKeptTogether.mock.calls[0]![2]()
      expect(askUnsendPlan).toHaveBeenCalledOnce()
      expect(writes).toEqual([])
    })

    it('applies through the open part’s page, whose Apply sends the rest with its own', async () => {
      const open = page('b', async () => ({ kind: 'applied', stage: 'review' }))
      await moveAssembly(fixture([inSetup('a'), 1], [inSetup('b'), 2]), 'review', {
        planPage: open,
      })
      expect(open.apply).toHaveBeenCalledOnce()
      expect(applyKeptTogether).not.toHaveBeenCalled()
      expect(writes).toEqual([])
    })

    it('stays, naming the part, where the Apply is refused', async () => {
      applyKeptTogether.mockResolvedValueOnce({
        kind: 'refused',
        reason: 'Bolt: Pick a stock.',
        partId: 'b',
      })
      const moving = moveAssembly(fixture([inSetup('a'), 1], [inSetup('b'), 2]), 'review')
      await expect(moving).rejects.toThrow(PlanNotApplied)
      await expect(moving).rejects.toThrow('Bolt: Pick a stock.')
      expect(writes).toEqual([])
    })

    it('moves nothing where unsending is put away', async () => {
      applyKeptTogether.mockResolvedValueOnce({ kind: 'declined' })
      await moveAssembly(fixture([inSetup('a'), 1], [inSetup('b'), 2]), 'review')
      expect(writes).toEqual([])
    })

    it('is the move alone with none held', async () => {
      await moveAssembly(fixture([inSetup('a'), 1], [inSetup('b'), 2]), 'review')
      expect(writes).toEqual(['stage F review'])
    })
  })

  it('moves nothing forward off the Plan page while any part made holds edits', async () => {
    kept.mockImplementation((id) => id === 'b')
    await expect(
      moveAssembly(fixture([inReview('a'), 1], [inReview('b'), 1]), 'estimate'),
    ).rejects.toThrow('Apply or discard your plan changes first.')
    await moveAssembly(fixture([inReview('a'), 1], [inReview('b'), 0]), 'estimate')
    expect(writes).toEqual(['stage F estimate'])
  })
})

describe('moving a quote’s status', () => {
  it('moves forward in one stage write, which signs the parts off on the server', async () => {
    await changeQuoteStatus('q1', 'estimated', null)
    expect(writes).toEqual(['stage estimated'])
  })

  it('says why the server refused to sign the parts off: a stock body’s size still to come', async () => {
    const pending = new ApiError(
      'Plate is cut from a body of Washer, which has no size yet, so its material can’t be priced.',
      409,
      { error: 'stock_size_pending' },
    )
    stage.mockRejectedValueOnce(pending)
    await expect(changeQuoteStatus('q1', 'estimated', null)).rejects.toBe(pending)
  })

  it('un-sends first, then takes every approval back, read fresh: parts return to Estimate', async () => {
    read.mockResolvedValue(quoteWith([inQuote('a'), inEstimate('b'), inSetup('c')]))
    await changeQuoteStatus('q1', 'new', { id: 'rev-2', number: 2 })
    expect(read).toHaveBeenCalledWith('q1', 2)
    expect(writes).toEqual(['stage open', 'estimate A false'])
  })

  it('takes each assembly’s approval back once, however many of its parts are in Quote', async () => {
    read.mockResolvedValue(
      quoteWith([
        inQuote('a'),
        { ...inQuote('b'), assemblyId: 'A' },
        inQuote('c'),
        inEstimate('d'),
      ]),
    )
    await changeQuoteStatus('q1', 'new', null)
    expect(writes).toEqual(['stage open', 'estimate A false', 'estimate C false'])
  })
})
